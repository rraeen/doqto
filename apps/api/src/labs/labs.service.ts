import {
  CreateLabBookingRequestSchema,
  LAB_PATIENT_CANCELLABLE,
  LAB_PAYMENT_WINDOW_MINUTES,
  LAB_REPORT_NOTICE_VERSION,
  LAB_REQUEST_EXPIRY_HOURS,
  RescheduleLabBookingRequestSchema,
  type HealthRecord,
  type LabBooking as LabBookingDto,
  type LabBookingList,
  type LabBookingStatus,
  type LabCompareList,
  type LabList,
  type LabProfile,
  type LabReportLink,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomInt } from 'node:crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { addDays, istDate } from '../common/time/ist';
import { AppConfig } from '../config/app-config.service';
import { STORAGE_PROVIDER, type StorageProvider } from '../integrations';
import { PlatformSettingsReader } from '../settings/platform-settings.reader';
import { RecordsService } from '../records/records.service';
import { User } from '../users/user.schema';
import { LabNotificationsService } from './lab-notifications.service';
import { LabPaymentsService } from './lab-payments.service';
import { LabRefundService } from './lab-refund.service';
import { LabReportAccessService } from './lab-report-access.service';
import {
  Lab,
  LabBooking,
  LabCategory,
  LabTest,
  type LabBookingDocument,
  type LabDocument,
} from './lab.schema';
import { bookingIssue, LAB_SLOT_STATUSES, requestsPaused } from './lab-booking-rules';
import { toCatalogue, toLabBooking } from './lab-presenters';

/** Most days ahead a patient can book, and requests that can wait for an answer at once. */
const BOOK_AHEAD_DAYS = 30;
const OPEN_REQUESTS_MAX = 10;
/** Requests closed in one job run, oldest first. The next run picks up the rest. */
export const LAB_EXPIRY_BATCH = 100;
const REPORT_LINK_TTL_SECONDS = 300;
/** No 0/O, 1/I: easy to read out loud. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const code = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
const statusEntry = (status: LabBookingStatus, at = new Date()) => ({ status, at });

/** What patients may see: approved or switched on, and not hidden by Doqto (LB-23). */
const PUBLIC_LAB = { isListed: true, adminHiddenAt: null } as const;
const PUBLIC_TEST = { active: true, adminHiddenAt: null } as const;

/**
 * Labs for patients: browsing the approved labs and their tests, sending a booking request,
 * following it and downloading the report. The lab accepts or rejects; the patient pays at the lab,
 * or online first (LB-35, `LabPaymentsService`). A request nobody answers within a day expires.
 */
@Injectable()
export class LabsService {
  constructor(
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(LabCategory.name) private readonly categories: Model<LabCategory>,
    @InjectModel(LabTest.name) private readonly tests: Model<LabTest>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    private readonly records: RecordsService,
    private readonly alerts: LabNotificationsService,
    private readonly access: LabReportAccessService,
    /** Online payment (LB-35). Optional so older unit tests can build the service without it. */
    @Optional() private readonly payments?: LabPaymentsService,
    /** Refunds of online payments (LB-36). Optional for the same reason. */
    @Optional() private readonly refunds?: LabRefundService,
    /** The saved payment window (AD-06). Optional for the same reason. */
    @Optional() private readonly settings?: PlatformSettingsReader,
  ) {}

  // ---- browsing (public) ---------------------------------------------------------------------

  /**
   * The listed labs. `city` narrows to one city; `q` finds labs by test name, lab name or city, so a
   * patient can search "thyroid" and get the labs that offer it.
   */
  async list(city?: string, q?: string): Promise<LabList> {
    const filter: Record<string, unknown> = { ...PUBLIC_LAB };
    if (city?.trim()) filter.city = city.trim().toLowerCase();
    const needle = q?.trim().slice(0, 60);
    const matches = new Map<string, string[]>();
    if (needle) {
      const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const hits = await this.tests
        .find({ name: re, ...PUBLIC_TEST }, { unitId: 1, name: 1 })
        .limit(500)
        .exec();
      for (const h of hits) {
        const key = h.unitId.toHexString();
        matches.set(key, [...(matches.get(key) ?? []), h.name]);
      }
      filter.$or = [
        { name: re },
        { cityLabel: re },
        { unitId: { $in: hits.map((h) => h.unitId) } },
      ];
    }
    const labs = await this.labs.find(filter).sort({ name: 1 }).limit(100).exec();
    const counts = await this.tests.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { unitId: { $in: labs.map((l) => l.unitId) }, ...PUBLIC_TEST } },
      { $group: { _id: '$unitId', n: { $sum: 1 } } },
    ]);
    const byUnit = new Map(counts.map((c) => [c._id.toHexString(), c.n]));
    return {
      items: labs.map((l) => ({
        id: l._id.toHexString(),
        slug: l.slug,
        name: l.name,
        city: l.cityLabel,
        nablAccredited: l.nablAccredited,
        homeCollection: l.homeCollection,
        turnaroundHours: l.turnaroundHours ?? null,
        testCount: byUnit.get(l.unitId.toHexString()) ?? 0,
        matchedTests: (matches.get(l.unitId.toHexString()) ?? []).slice(0, 4),
      })),
    };
  }

  /**
   * One row per matching test, so a patient can compare the price. Order is price, or the chosen
   * city first and then price. A lab's fee never changes the order. Distance stays empty until a
   * lab has a map point.
   */
  async compare(q?: string, sort: 'price' | 'nearest' = 'price', city?: string): Promise<LabCompareList> {
    const needle = q?.trim().slice(0, 60);
    if (!needle || needle.length < 2) return { items: [] };
    const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const tests = await this.tests.find({ name: re, ...PUBLIC_TEST }).limit(200).exec();
    const labs = await this.labs
      .find({ ...PUBLIC_LAB, unitId: { $in: tests.map((t) => t.unitId) } })
      .exec();
    const byUnit = new Map(labs.map((lab) => [lab.unitId.toHexString(), lab]));
    const cityKey = city?.trim().toLowerCase() ?? '';
    const items = tests.flatMap((test) => {
      const lab = byUnit.get(test.unitId.toHexString());
      if (!lab) return [];
      return [
        {
          labId: lab._id.toHexString(),
          slug: lab.slug,
          labName: lab.name,
          city: lab.cityLabel,
          testId: test._id.toHexString(),
          testName: test.name,
          pricePaise: test.pricePaise,
          homeCollection: Boolean(lab.homeCollection && test.homeCollection),
          distanceKm: null,
        },
      ];
    });
    items.sort((a, b) => {
      if (sort === 'nearest' && cityKey) {
        const rank = (cityName: string) => (cityName.toLowerCase() === cityKey ? 0 : 1);
        const byCity = rank(a.city) - rank(b.city);
        if (byCity !== 0) return byCity;
      }
      return a.pricePaise - b.pricePaise || a.labName.localeCompare(b.labName);
    });
    return { items: items.slice(0, 50) };
  }

  private async listed(slug: string): Promise<LabDocument> {
    const lab = await this.labs.findOne({ slug, ...PUBLIC_LAB }).exec();
    if (!lab) throw AppException.notFound('Lab not found');
    return lab;
  }

  async profile(slug: string): Promise<LabProfile> {
    const lab = await this.listed(slug);
    const [categories, tests] = await Promise.all([
      this.categories.find({ unitId: lab.unitId }).exec(),
      this.tests.find({ unitId: lab.unitId, ...PUBLIC_TEST }).exec(),
    ]);
    return {
      id: lab._id.toHexString(),
      slug: lab.slug,
      name: lab.name,
      city: lab.cityLabel,
      address: lab.address,
      nablAccredited: lab.nablAccredited,
      homeCollection: lab.homeCollection,
      turnaroundHours: lab.turnaroundHours ?? null,
      testCount: tests.length,
      matchedTests: [],
      phone: lab.phone ?? null,
      about: lab.about ?? null,
      photoUrl: lab.photoUrl ?? null,
      hours: lab.hours ?? [],
      closedDates: lab.closedDates ?? [],
      homePins: lab.homePins ?? [],
      capacity: {
        morning: lab.capacity?.morning ?? null,
        afternoon: lab.capacity?.afternoon ?? null,
        evening: lab.capacity?.evening ?? null,
      },
      noticeHours: lab.noticeHours ?? 2,
      acceptingRequests: !requestsPaused(lab),
      onlinePayment: this.onlinePaymentOn(),
      catalogue: toCatalogue(categories, tests),
    };
  }

  // ---- bookings (the signed-in patient) ------------------------------------------------------

  /**
   * Requests the lab never answered are closed. List reads use this as a backup for the minute
   * job. Both go through `expireDue`, so the patient still gets the expiry message.
   */
  async expireStale(now = new Date()): Promise<void> {
    await this.expireDue(now, LAB_EXPIRY_BATCH);
    if (this.payments) await this.expireUnpaid(now);
  }

  /** Whether patients may choose to pay online (LB-35, `LAB_ONLINE_PAYMENTS_ENABLED`). */
  private onlinePaymentOn(): boolean {
    return Boolean(this.payments) && this.config.labOnlinePaymentsEnabled;
  }

  /**
   * Bookings not paid online within their window (their own saved one, AD-06, else
   * `LAB_PAYMENT_WINDOW_MINUTES`) end as `expired` (LB-35, the same
   * rule as pharmacy orders). The lab never saw them, so nobody is told. A conditional update, so a
   * payment that lands at the same moment wins or loses cleanly; a capture after this is recorded
   * on the booking by `LabPaymentsService` and owed back (LB-36).
   */
  async expireUnpaid(now = new Date(), limit = LAB_EXPIRY_BATCH): Promise<number> {
    const candidates = await this.bookings
      .find(
        {
          status: 'payment_pending',
          $expr: {
            $lt: [
              {
                $add: [
                  '$createdAt',
                  {
                    $multiply: [
                      { $ifNull: ['$onlinePayment.windowMinutes', LAB_PAYMENT_WINDOW_MINUTES] },
                      60_000,
                    ],
                  },
                ],
              },
              now,
            ],
          },
        },
        { _id: 1 },
      )
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean()
      .exec();
    let moved = 0;
    for (const c of candidates) {
      const updated = await this.bookings
        .findOneAndUpdate(
          { _id: c._id, status: 'payment_pending' },
          { $set: { status: 'expired' }, $push: { statusHistory: statusEntry('expired', now) } },
          { new: true },
        )
        .exec();
      if (updated) moved += 1;
    }
    return moved;
  }

  /**
   * Up to one batch of unanswered requests older than a day. Each move is a conditional update, so
   * a second run cannot expire the same request twice. The expiry message is sent for each booking
   * this run actually moved.
   */
  async expireDue(now = new Date(), limit = LAB_EXPIRY_BATCH): Promise<LabBookingDocument[]> {
    const cutoff = new Date(now.getTime() - LAB_REQUEST_EXPIRY_HOURS * 3_600_000);
    const candidates = await this.bookings
      .find({ status: 'requested', createdAt: { $lt: cutoff } }, { _id: 1 })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean()
      .exec();
    const moved: LabBookingDocument[] = [];
    for (const c of candidates) {
      const updated = await this.bookings
        .findOneAndUpdate(
          { _id: c._id, status: 'requested' },
          { $set: { status: 'expired' }, $push: { statusHistory: statusEntry('expired', now) } },
          { new: true },
        )
        .exec();
      if (!updated) continue;
      moved.push(updated);
      await this.alerts.expired(updated);
      // Paid online and never answered: the whole payment goes back (LB-36).
      if (updated.onlinePayment?.paymentId) await this.refunds?.refundWhole(updated, 'expired');
    }
    return moved;
  }

  async create(
    userId: string,
    slug: string,
    raw: unknown,
    now = new Date(),
  ): Promise<LabBookingDto> {
    const body = zodCheck(CreateLabBookingRequestSchema, raw);
    const lab = await this.listed(slug);
    await this.expireStale(now);

    const today = istDate(now);
    if (body.date < today || body.date > addDays(today, BOOK_AHEAD_DAYS)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'date', message: `Pick a day in the next ${BOOK_AHEAD_DAYS} days` }],
        },
      );
    }

    const wanted = [...new Set(body.testIds)];
    const tests = await this.tests
      .find({
        _id: { $in: wanted.map((id) => new Types.ObjectId(id)) },
        unitId: lab.unitId,
        ...PUBLIC_TEST,
      })
      .exec();
    if (tests.length !== wanted.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'testIds', message: 'Some of these tests are no longer offered' }],
        },
      );
    }
    if (body.mode === 'home' && !(lab.homeCollection && tests.every((t) => t.homeCollection))) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'mode', message: 'Home collection is not available for these tests' }],
        },
      );
    }
    const taken = await this.bookings
      .countDocuments({
        unitId: lab.unitId,
        date: body.date,
        window: body.window,
        status: { $in: [...LAB_SLOT_STATUSES] },
      })
      .exec();
    const issue = bookingIssue(lab, body, taken, now);
    if (issue) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [issue],
      });
    }

    const owner = new Types.ObjectId(userId);
    const open = await this.bookings
      .countDocuments({ patientUserId: owner, status: { $in: ['requested', 'payment_pending'] } })
      .exec();
    if (open >= OPEN_REQUESTS_MAX) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'You have several requests waiting for a lab. Wait for an answer before sending more.',
      );
    }
    const user = await this.users.findById(owner, { phone: 1 }).lean().exec();
    if (!user) throw AppException.unauthenticated();

    const items = tests.map((t) => ({ testId: t._id, name: t.name, pricePaise: t.pricePaise }));
    // The total is always the server's, from the tests' current prices (LB-35 pays exactly this).
    const totalPaise = items.reduce((sum, i) => sum + i.pricePaise, 0);
    const online = body.paymentMethod === 'online';
    if (online && !this.onlinePaymentOn()) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'paymentMethod', message: 'Online payment is not available. Pay at the lab' }],
      });
    }
    if (online && totalPaise <= 0) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'paymentMethod', message: 'There is nothing to pay online. Pay at the lab' }],
      });
    }
    const bookingCode = code();
    const windowMinutes = online ? await this.settings?.paymentWindow('lab') : undefined;
    const gateway = online ? await this.payments!.openOrder(totalPaise, bookingCode) : null;
    const first: LabBookingStatus = online ? 'payment_pending' : 'requested';
    const created = await this.bookings.create({
      patientUserId: owner,
      labId: lab._id,
      unitId: lab.unitId,
      code: bookingCode,
      patientName: body.patientName,
      patientPhone: user.phone,
      items,
      totalPaise,
      mode: body.mode,
      date: body.date,
      window: body.window,
      ...(body.mode === 'home' ? { address: body.address } : {}),
      ...(body.note ? { note: body.note } : {}),
      status: first,
      statusHistory: [statusEntry(first, now)],
      paymentMethod: online ? 'online' : 'at_lab',
      ...(gateway
        ? {
            onlinePayment: {
              status: 'pending',
              gateway: gateway.gateway,
              gatewayOrderId: gateway.orderId,
              previousGatewayOrderIds: [],
              amountPaise: gateway.amountPaise,
              paymentId: null,
              paidAt: null,
              ...(windowMinutes ? { windowMinutes } : {}),
            },
          }
        : {}),
      recordsConsentAt: now,
      recordsNoticeVersion: LAB_REPORT_NOTICE_VERSION,
      isDemo: this.config.isDemo,
    });
    // An online booking reaches the lab only once it is paid (`LabPaymentsService`).
    if (!online) await this.alerts.requestReceived(created);
    return toLabBooking(created, lab, this.payments?.checkoutKey);
  }

  private async present(rows: LabBookingDocument[]): Promise<LabBookingDto[]> {
    const labs = await this.labs.find({ _id: { $in: rows.map((r) => r.labId) } }).exec();
    const byId = new Map(labs.map((l) => [l._id.toHexString(), l]));
    return rows.flatMap((b) => {
      const lab = byId.get(b.labId.toHexString());
      return lab ? [toLabBooking(b, lab, this.payments?.checkoutKey)] : [];
    });
  }

  async mine(userId: string): Promise<LabBookingList> {
    await this.expireStale();
    const rows = await this.bookings
      .find({ patientUserId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .limit(100)
      .exec();
    return { items: await this.present(rows) };
  }

  private async owned(userId: string, id: string): Promise<LabBookingDocument> {
    const b = isValidObjectId(id)
      ? await this.bookings.findOne({ _id: id, patientUserId: new Types.ObjectId(userId) }).exec()
      : null;
    if (!b) throw AppException.notFound('Booking not found');
    return b;
  }

  async one(userId: string, id: string): Promise<LabBookingDto> {
    await this.expireStale();
    const [dto] = await this.present([await this.owned(userId, id)]);
    if (!dto) throw AppException.notFound('Booking not found');
    return dto;
  }

  /** Until the lab has the sample. Two taps, or a lab accepting at the same moment, cannot clash. */
  async cancel(userId: string, id: string, now = new Date()): Promise<LabBookingDto> {
    const b = await this.owned(userId, id);
    const updated = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: { $in: LAB_PATIENT_CANCELLABLE } },
        {
          $set: { status: 'cancelled_by_patient' },
          $push: { statusHistory: statusEntry('cancelled_by_patient', now) },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This booking can no longer be cancelled here. Contact the lab.',
        { status: b.status },
      );
    }
    await this.alerts.cancelled(updated);
    // Cancelled before collection: a payment made online goes back in full (LB-36). A gateway
    // failure does not undo the cancel; the refund is retried.
    if (updated.onlinePayment?.paymentId) await this.refunds?.refundWhole(updated, 'cancelled_by_patient', userId);
    const [dto] = await this.present([(await this.bookings.findById(updated._id).exec()) ?? updated]);
    return dto!;
  }

  /**
   * Move the day or window before the sample is collected. The lab sees a new request, the day-long
   * clock starts again, and the history keeps the time that was replaced (LB-10).
   */
  async reschedule(userId: string, id: string, raw: unknown, now = new Date()): Promise<LabBookingDto> {
    const body = zodCheck(RescheduleLabBookingRequestSchema, raw);
    const b = await this.owned(userId, id);
    if (!LAB_PATIENT_CANCELLABLE.includes(b.status)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This booking can no longer be moved. Contact the lab.',
        { status: b.status },
      );
    }
    const lab = await this.labs.findById(b.labId).exec();
    if (!lab) throw AppException.notFound('Lab not found');
    const today = istDate(now);
    if (body.date < today || body.date > addDays(today, BOOK_AHEAD_DAYS)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'date', message: `Pick a day in the next ${BOOK_AHEAD_DAYS} days` }],
      });
    }
    const address = body.address ?? b.address;
    const taken = await this.bookings
      .countDocuments({
        unitId: lab.unitId,
        date: body.date,
        window: body.window,
        status: { $in: [...LAB_SLOT_STATUSES] },
      })
      .exec();
    const holdsSlot =
      b.date === body.date &&
      b.window === body.window &&
      (LAB_SLOT_STATUSES as readonly string[]).includes(b.status);
    const issue = bookingIssue(
      lab,
      { mode: b.mode, date: body.date, window: body.window, address },
      holdsSlot ? Math.max(0, taken - 1) : taken,
      now,
    );
    if (issue) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [issue],
      });
    }
    const updated = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: { $in: LAB_PATIENT_CANCELLABLE } },
        {
          $set: {
            date: body.date,
            window: body.window,
            status: 'requested',
            createdAt: now,
            requestNotifiedAt: null,
            expiryWarnedAt: null,
            assignedToAccountId: null,
            arrivedAt: null,
            ...(b.mode === 'home' ? { address } : {}),
          },
          $push: {
            statusHistory: {
              status: 'requested',
              at: now,
              date: b.date,
              window: b.window,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This booking can no longer be moved. Contact the lab.',
        { status: b.status },
      );
    }
    await this.alerts.requestReceived(updated);
    const [dto] = await this.present([updated]);
    return dto!;
  }

  /** Removes replaced report files once they have been kept for 30 days (LB-12). */
  async purgeRetiredReports(now = new Date()): Promise<void> {
    const due = await this.bookings
      .find({ 'retiredReports.deleteAfter': { $lte: now } })
      .limit(50)
      .exec();
    for (const booking of due) {
      const gone = (booking.retiredReports ?? []).filter((file) => file.deleteAfter <= now);
      booking.retiredReports = (booking.retiredReports ?? []).filter((file) => file.deleteAfter > now);
      for (const file of gone) {
        await this.storage.deletePrivate(file.key).catch(() => undefined);
      }
      await booking.save();
    }
  }

  /**
   * Keeps a copy of the report in the patient's Records, when they ask (ADR 0008).
   * Switched off while reports are not enabled: this is a new copy.
   */
  async saveReportToRecords(userId: string, id: string): Promise<HealthRecord> {
    if (!this.config.labReportsEnabled)
      throw AppException.notFound('Reports are not available yet');
    const b = await this.owned(userId, id);
    if (!b.reportKey || (b.status !== 'report_ready' && b.status !== 'completed')) {
      throw AppException.notFound('The report is not ready yet');
    }
    const lab = await this.labs.findById(b.labId, { name: 1, cityLabel: 1 }).exec();
    const file = await this.storage.readPrivate(b.reportKey);
    const ext = b.reportKey.split('.').pop() ?? 'pdf';
    return this.records.saveLabReportOnRequest({
      userId: b.patientUserId,
      labBookingId: b._id,
      labName: lab?.name ?? 'Lab',
      labCity: lab?.cityLabel ?? '',
      testNames: b.items.map((i) => i.name),
      date: b.date,
      file: {
        buffer: file.body,
        mimetype: file.contentType,
        originalname: `lab-report-${b.code}.${ext}`,
        size: file.body.length,
      },
    });
  }

  /** A link that works for 5 minutes. An existing report stays available when new uploads are off. */
  async reportLink(userId: string, id: string, now = new Date()): Promise<LabReportLink> {
    const b = await this.owned(userId, id);
    if (!b.reportKey || (b.status !== 'report_ready' && b.status !== 'completed')) {
      throw AppException.notFound('The report is not ready yet');
    }
    await this.audit.record({
      actorUserId: userId,
      action: 'lab.report.read',
      entity: 'labBookings',
      entityId: b._id,
    });
    const url = await this.storage.signedUrl(b.reportKey, REPORT_LINK_TTL_SECONDS);
    await this.access.record({
      bookingId: b._id.toHexString(),
      actorId: userId,
      actorName: b.patientName,
      role: 'patient',
      action: 'download',
      at: now,
    });
    return {
      url,
      expiresAt: new Date(now.getTime() + REPORT_LINK_TTL_SECONDS * 1000).toISOString(),
      fileName: `lab-report-${b.code}.${b.reportKey.split('.').pop() ?? 'pdf'}`,
    };
  }
}
