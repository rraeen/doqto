import {
  CreateLabCategoryRequestSchema,
  CreateLabTestRequestSchema,
  LAB_BOOKING_STATUSES,
  LabAssignRequestSchema,
  LabBookingDecisionRequestSchema,
  LabProgressRequestSchema,
  hasPermission,
  UpdateLabTestRequestSchema,
  type LabBookingStatus,
  type LabCatalogue,
  type LabCollectors,
  type LabConsoleBooking,
  type LabConsoleBookingList,
  type LabReportLink,
  type LabTest as LabTestDto,
  type LabCategory as LabCategoryDto,
  type Workspace,
  RecordLabPaymentRequestSchema,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { storeOrReject, type UploadedBlob } from '../common/http/upload';
import { zodCheck } from '../common/http/zod-check';
import { AppConfig } from '../config/app-config.service';
import { Account } from '../console-auth/account.schema';
import { Membership } from '../console-auth/organization.schema';
import { requirePermission, WorkspacesService } from '../console-auth/workspaces.service';
import { STORAGE_PROVIDER, type StorageProvider } from '../integrations';
import { RecordsService } from '../records/records.service';
import { Lab, LabBooking, LabCategory, LabTest, type LabBookingDocument } from './lab.schema';
import { toCatalogue, toConsoleBooking, toLabTest } from './lab-presenters';
import { LabLedgerService } from './lab-ledger.service';
import { LabNotificationsService } from './lab-notifications.service';
import { LabRefundService } from './lab-refund.service';
import { LabReportAccessService } from './lab-report-access.service';
import { LabsService } from './labs.service';

const REPORT_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const entry = (status: LabBookingStatus, at = new Date()) => ({ status, at });

/**
 * The lab's side in the console. Every route names the lab service in its path; the member must
 * belong to it and hold the permission for what they do (the owner holds them all):
 * `catalogue` (tests and prices), `bookings` (accept or reject, close), `collection` (collect
 * samples, assign who collects) and `reports` (processing and the report file).
 */
const LAB_PAYABLE = [
  'accepted',
  'sample_collected',
  'processing',
  'report_ready',
  'completed',
] as const;

@Injectable()
export class ConsoleLabService {
  constructor(
    @InjectModel(LabCategory.name) private readonly categories: Model<LabCategory>,
    @InjectModel(LabTest.name) private readonly tests: Model<LabTest>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly workspaces: WorkspacesService,
    private readonly patientSide: LabsService,
    private readonly records: RecordsService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    private readonly alerts: LabNotificationsService,
    private readonly access: LabReportAccessService,
    /** Refunds of online payments (LB-36). Optional so older unit tests can build the service. */
    @Optional() private readonly refunds?: LabRefundService,
    /** The money ledger (LB-37): an online payment is payable once the report is ready. */
    @Optional() private readonly ledger?: LabLedgerService,
  ) {}

  /** The approved lab of this account, if the member holds one of the permissions. */
  private async scope(accountId: string, unitId: string, ...anyOf: string[]): Promise<Workspace> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    requirePermission(ws, ...anyOf);
    if (ws.status !== 'verified') {
      throw AppException.forbidden('The lab opens once Doqto approves your application');
    }
    return ws;
  }

  /**
   * A field collector: staff who may collect samples but manage no bookings and no reports. They
   * see and work only the pickups assigned to them, and cannot hand pickups to anyone.
   */
  private collectorOnly(ws: Workspace): boolean {
    return ws.role === 'staff' && !hasPermission(ws, 'bookings') && !hasPermission(ws, 'reports');
  }

  // ---- catalogue -----------------------------------------------------------------------------

  async catalogue(accountId: string, unitId: string): Promise<LabCatalogue> {
    await this.scope(accountId, unitId, 'catalogue');
    const uid = new Types.ObjectId(unitId);
    const [categories, tests] = await Promise.all([
      this.categories.find({ unitId: uid }).exec(),
      this.tests.find({ unitId: uid }).exec(),
    ]);
    return toCatalogue(categories, tests);
  }

  async createCategory(accountId: string, unitId: string, body: unknown): Promise<LabCategoryDto> {
    await this.scope(accountId, unitId, 'catalogue');
    const input = zodCheck(CreateLabCategoryRequestSchema, body);
    try {
      const c = await this.categories.create({
        unitId: new Types.ObjectId(unitId),
        name: input.name,
      });
      await this.audit.record({
        actorUserId: accountId,
        action: 'lab.catalogue.category',
        entity: 'labCategories',
        entityId: c._id,
        after: { unitId },
      });
      return { id: c._id.toHexString(), name: c.name };
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'You already have this category.');
      }
      throw e;
    }
  }

  /** A category must belong to this lab. */
  private async categoryName(unitId: string, categoryId: string | null | undefined) {
    if (!categoryId) return { id: undefined, name: null };
    const c = isValidObjectId(categoryId)
      ? await this.categories
          .findOne({ _id: categoryId, unitId: new Types.ObjectId(unitId) })
          .exec()
      : null;
    if (!c) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'categoryId', message: 'Choose one of your categories' }],
        },
      );
    }
    return { id: c._id, name: c.name };
  }

  async createTest(accountId: string, unitId: string, body: unknown): Promise<LabTestDto> {
    await this.scope(accountId, unitId, 'catalogue');
    const input = zodCheck(CreateLabTestRequestSchema, body);
    const category = await this.categoryName(unitId, input.categoryId);
    const t = await this.tests.create({
      unitId: new Types.ObjectId(unitId),
      name: input.name,
      pricePaise: input.pricePaise,
      ...(category.id ? { categoryId: category.id } : {}),
      ...(input.sampleType ? { sampleType: input.sampleType } : {}),
      ...(input.preparation ? { preparation: input.preparation } : {}),
      ...(input.turnaroundHours ? { turnaroundHours: input.turnaroundHours } : {}),
      homeCollection: input.homeCollection ?? false,
      active: input.active ?? true,
    });
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.catalogue.test',
      entity: 'labTests',
      entityId: t._id,
      after: { unitId, active: t.active },
    });
    return toLabTest(t, category.name);
  }

  async updateTest(
    accountId: string,
    unitId: string,
    testId: string,
    body: unknown,
  ): Promise<LabTestDto> {
    await this.scope(accountId, unitId, 'catalogue');
    const input = zodCheck(UpdateLabTestRequestSchema, body);
    const t = isValidObjectId(testId)
      ? await this.tests.findOne({ _id: testId, unitId: new Types.ObjectId(unitId) }).exec()
      : null;
    if (!t) throw AppException.notFound('Test not found');
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const key of ['name', 'pricePaise', 'homeCollection', 'active'] as const) {
      if (input[key] !== undefined) set[key] = input[key];
    }
    for (const key of ['sampleType', 'preparation', 'turnaroundHours'] as const) {
      if (input[key] === undefined) continue;
      if (input[key] === null) unset[key] = '';
      else set[key] = input[key];
    }
    if (input.categoryId !== undefined) {
      const c = await this.categoryName(unitId, input.categoryId);
      if (c.id) set.categoryId = c.id;
      else unset.categoryId = '';
    }
    const updated = await this.tests
      .findOneAndUpdate(
        { _id: t._id },
        {
          ...(Object.keys(set).length ? { $set: set } : {}),
          ...(Object.keys(unset).length ? { $unset: unset } : {}),
        },
        { new: true },
      )
      .exec();
    const category = updated?.categoryId
      ? await this.categories.findById(updated.categoryId).exec()
      : null;
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.catalogue.test',
      entity: 'labTests',
      entityId: t._id,
      after: { unitId, active: updated?.active ?? t.active },
    });
    return toLabTest(updated!, category?.name ?? null);
  }

  // ---- bookings ------------------------------------------------------------------------------

  private async assignees(rows: LabBookingDocument[]) {
    const ids = [
      ...new Set(rows.flatMap((r) => (r.assignedToAccountId ? [r.assignedToAccountId] : []))),
    ];
    const accounts = ids.length
      ? await this.accounts.find({ _id: { $in: ids } }, { name: 1 }).exec()
      : [];
    return new Map(
      accounts.map((a) => [a._id.toHexString(), { id: a._id.toHexString(), name: a.name }]),
    );
  }

  private async view(rows: LabBookingDocument[]): Promise<LabConsoleBooking[]> {
    const names = await this.assignees(rows);
    return rows.map((b) =>
      toConsoleBooking(
        b,
        b.assignedToAccountId ? (names.get(b.assignedToAccountId.toHexString()) ?? null) : null,
      ),
    );
  }

  /** Newest day first. Any of the booking permissions opens the list. */
  async list(accountId: string, unitId: string, status?: string): Promise<LabConsoleBookingList> {
    const ws = await this.scope(accountId, unitId, 'bookings', 'collection', 'reports');
    await this.patientSide.expireStale();
    // A booking waiting for its online payment is not the lab's yet (LB-35).
    const filter: Record<string, unknown> = {
      unitId: new Types.ObjectId(unitId),
      status: { $ne: 'payment_pending' },
    };
    if (this.collectorOnly(ws)) filter.assignedToAccountId = new Types.ObjectId(accountId);
    if (status) {
      if (!(LAB_BOOKING_STATUSES as readonly string[]).includes(status)) {
        throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Unknown status');
      }
      if (status !== 'payment_pending') filter.status = status;
    }
    const rows = await this.bookings
      .find(filter)
      .sort({ date: -1, createdAt: -1 })
      .limit(200)
      .exec();
    return { items: await this.view(rows), reportsEnabled: this.config.labReportsEnabled };
  }

  private async load(unitId: string, bookingId: string): Promise<LabBookingDocument> {
    const b = isValidObjectId(bookingId)
      ? await this.bookings
          .findOne({
            _id: bookingId,
            unitId: new Types.ObjectId(unitId),
            status: { $ne: 'payment_pending' },
          })
          .exec()
      : null;
    if (!b) throw AppException.notFound('Booking not found');
    return b;
  }

  /** Moves the booking one step, only from a status it is allowed to leave. */
  private async step(
    b: LabBookingDocument,
    from: LabBookingStatus[],
    to: LabBookingStatus,
    extra: Record<string, unknown> = {},
  ): Promise<LabBookingDocument> {
    const updated = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: { $in: from } },
        { $set: { status: to, ...extra }, $push: { statusHistory: entry(to) } },
        { new: true },
      )
      .exec();
    if (!updated) throw await this.changed(b);
    return updated;
  }

  /** Lost a race (the patient cancelled, or someone else got there first): say what it is now. */
  private async changed(b: LabBookingDocument): Promise<AppException> {
    const now = await this.bookings.findById(b._id, { status: 1 }).exec();
    return new AppException(
      HttpStatus.CONFLICT,
      'CONFLICT',
      'This booking has changed. Refresh to see where it is now.',
      { status: now?.status ?? b.status },
    );
  }

  async decide(
    accountId: string,
    unitId: string,
    bookingId: string,
    body: unknown,
  ): Promise<LabConsoleBooking> {
    await this.scope(accountId, unitId, 'bookings');
    const input = zodCheck(LabBookingDecisionRequestSchema, body);
    const b = await this.load(unitId, bookingId);
    const updated =
      input.decision === 'accept'
        ? await this.step(b, ['requested'], 'accepted')
        : await this.step(b, ['requested'], 'rejected', { rejectReason: input.reason });
    await this.record(accountId, `lab.booking.${input.decision}`, updated, b.status);
    if (input.decision === 'accept') await this.alerts.accepted(updated);
    else await this.alerts.rejected(updated);
    if (input.decision === 'reject' && updated.onlinePayment?.paymentId) {
      // The lab said no: the whole online payment goes back (LB-36). Never undoes the rejection.
      await this.refunds?.refundWhole(updated, 'rejected', accountId);
      const fresh = await this.bookings.findById(updated._id).exec();
      return (await this.view([fresh ?? updated]))[0]!;
    }
    return (await this.view([updated]))[0]!;
  }

  async progress(
    accountId: string,
    unitId: string,
    bookingId: string,
    body: unknown,
  ): Promise<LabConsoleBooking> {
    const input = zodCheck(LabProgressRequestSchema, body);
    const rule = {
      arrived: { perm: 'collection', from: ['accepted'], to: 'accepted' },
      collected: { perm: 'collection', from: ['accepted'], to: 'sample_collected' },
      no_show: { perm: 'collection', from: ['accepted'], to: 'no_show' },
      processing: { perm: 'reports', from: ['sample_collected'], to: 'processing' },
      completed: { perm: 'bookings', from: ['report_ready'], to: 'completed' },
    } as const;
    const r = rule[input.step];
    const ws = await this.scope(accountId, unitId, r.perm);
    const b = await this.load(unitId, bookingId);
    // A field collector works only their own pickups; someone else's does not exist for them.
    if (this.collectorOnly(ws) && b.assignedToAccountId?.toHexString() !== accountId) {
      throw AppException.notFound('Booking not found');
    }
    if (input.step === 'arrived') {
      // Notes the time only; the booking stays where it is. Pressing it again keeps the first time.
      const updated = await this.bookings
        .findOneAndUpdate(
          { _id: b._id, status: { $in: [...r.from] } },
          { $set: { arrivedAt: b.arrivedAt ?? new Date() } },
          { new: true },
        )
        .exec();
      if (!updated) throw await this.changed(b);
      await this.record(accountId, 'lab.booking.arrived', updated, b.status);
      return (await this.view([updated]))[0]!;
    }
    const extra = input.step === 'no_show' ? { rejectReason: input.reason } : {};
    const updated = await this.step(b, [...r.from], r.to, extra);
    await this.record(accountId, `lab.booking.${r.to}`, updated, b.status);
    if (input.step === 'collected') await this.alerts.sampleCollected(updated);
    if (input.step === 'no_show') await this.alerts.missed(updated);
    if (input.step === 'completed' && updated.onlinePayment) await this.ledger?.syncBooking(updated);
    return (await this.view([updated]))[0]!;
  }

  /**
   * Records what the patient paid at the lab (LB-31). It can be corrected; every write, also after
   * the booking is completed, leaves an audit row with the old and new amount.
   */
  async recordPayment(
    accountId: string,
    unitId: string,
    bookingId: string,
    body: unknown,
  ): Promise<LabConsoleBooking> {
    await this.scope(accountId, unitId, 'bookings');
    const input = zodCheck(RecordLabPaymentRequestSchema, body);
    const b = await this.load(unitId, bookingId);
    if (b.paymentMethod === 'online') {
      // Paid through Doqto (LB-35): there is nothing to collect at the lab.
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This booking was paid online. There is no payment to record at the lab.',
        { status: b.status },
      );
    }
    if (!(LAB_PAYABLE as readonly string[]).includes(b.status)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'A payment can be recorded once the booking is accepted.',
        { status: b.status },
      );
    }
    const reason = input.reason?.trim() ?? '';
    const differs = input.amountPaise !== b.totalPaise;
    if (differs && reason.length < 3) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'reason', message: 'Say why the amount differs from the total' }],
        },
      );
    }
    const before = b.payment ? { amountPaise: b.payment.amountPaise, mode: b.payment.mode } : null;
    const updated = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: { $in: [...LAB_PAYABLE] } },
        {
          $set: {
            payment: {
              amountPaise: input.amountPaise,
              mode: input.mode,
              ...(differs ? { reason } : {}),
              paidAt: b.payment?.paidAt ?? new Date(),
              recordedBy: new Types.ObjectId(accountId),
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw await this.changed(b);
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.booking.payment',
      entity: 'labBookings',
      entityId: b._id,
      before: before ?? undefined,
      after: { unitId, code: b.code, amountPaise: input.amountPaise, mode: input.mode },
    });
    return (await this.view([updated]))[0]!;
  }

  /** Who collects the sample: the owner, or a staff member who has the collection permission. */
  async collectors(accountId: string, unitId: string): Promise<LabCollectors> {
    await this.scope(accountId, unitId, 'bookings', 'collection');
    const members = await this.memberships.find({ unitId: new Types.ObjectId(unitId) }).exec();
    const eligible = members.filter(
      (m) => m.role === 'owner' || m.permissions.includes('collection'),
    );
    const accounts = await this.accounts
      .find({ _id: { $in: eligible.map((m) => m.accountId) }, status: 'active' }, { name: 1 })
      .exec();
    return { items: accounts.map((a) => ({ accountId: a._id.toHexString(), name: a.name })) };
  }

  async assign(
    accountId: string,
    unitId: string,
    bookingId: string,
    body: unknown,
  ): Promise<LabConsoleBooking> {
    const ws = await this.scope(accountId, unitId, 'collection', 'bookings');
    if (this.collectorOnly(ws)) throw AppException.forbidden('Not allowed for your account');
    const input = zodCheck(LabAssignRequestSchema, body);
    const b = await this.load(unitId, bookingId);
    if (b.status !== 'accepted') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'Collection can be assigned once the booking is accepted.',
        {
          status: b.status,
        },
      );
    }
    if (input.accountId) {
      const eligible = (await this.collectors(accountId, unitId)).items.some(
        (c) => c.accountId === input.accountId,
      );
      if (!eligible) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are invalid',
          {
            issues: [{ path: 'accountId', message: 'Choose someone who collects samples' }],
          },
        );
      }
      b.assignedToAccountId = new Types.ObjectId(input.accountId);
    } else {
      b.assignedToAccountId = undefined;
    }
    await b.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.booking.assign',
      entity: 'labBookings',
      entityId: b._id,
      after: { code: b.code, from: b.status, to: b.status, assigned: Boolean(input.accountId) },
    });
    return (await this.view([b]))[0]!;
  }

  /**
   * A short-lived link for the lab. Existing reports stay open when new uploads are switched off.
   * Opening writes a log row and does not return the file itself.
   */
  async openReport(
    accountId: string,
    unitId: string,
    bookingId: string,
    now = new Date(),
  ): Promise<LabReportLink> {
    await this.scope(accountId, unitId, 'reports');
    const b = await this.load(unitId, bookingId);
    if (!b.reportKey || (b.status !== 'report_ready' && b.status !== 'completed')) {
      throw AppException.notFound('The report is not ready yet');
    }
    const account = await this.accounts.findById(accountId, { name: 1 }).exec();
    const ttl = 300;
    const url = await this.storage.signedUrl(b.reportKey, ttl);
    await this.access.record({
      bookingId: b._id.toHexString(),
      actorId: accountId,
      actorName: account?.name ?? 'Lab staff',
      role: 'lab',
      action: 'open',
      at: now,
    });
    return {
      url,
      expiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
      fileName: `lab-report-${b.code}.${b.reportKey.split('.').pop() ?? 'pdf'}`,
    };
  }

  // ---- reports (behind LAB_REPORTS_ENABLED) --------------------------------------------------

  /** Stores the report and tells the patient it is ready. Replacing a report keeps the booking ready. */
  async uploadReport(
    accountId: string,
    unitId: string,
    bookingId: string,
    file: UploadedBlob,
    reason?: string,
  ): Promise<LabConsoleBooking> {
    await this.scope(accountId, unitId, 'reports');
    if (!this.config.labReportsEnabled)
      throw AppException.notFound('Reports are not available yet');
    const b = await this.load(unitId, bookingId);
    if (!['sample_collected', 'processing', 'report_ready'].includes(b.status)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'A report can be added after the sample is collected.',
        {
          status: b.status,
        },
      );
    }
    const why = reason?.trim() ?? '';
    if (b.reportKey && why.length < 3) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'reason', message: 'Say why this report is being replaced' }],
        },
      );
    }
    const ext = REPORT_TYPES[file.mimetype] ?? 'bin';
    const stored = await storeOrReject(() =>
      this.storage.putPrivate({
        key: `labreports/${unitId}/${b._id.toHexString()}/${randomUUID()}.${ext}`,
        body: file.buffer,
        contentType: file.mimetype,
      }),
    );
    const oldKey = b.reportKey;
    const firstReport = !oldKey;
    const uploadedAt = new Date();
    const keptFor = new Date(uploadedAt.getTime() + 30 * 86_400_000);
    const report = {
      reportKey: stored.key,
      reportUploadedAt: uploadedAt,
      reportUploadedBy: new Types.ObjectId(accountId),
      ...(oldKey
        ? {
            retiredReports: [...(b.retiredReports ?? []), { key: oldKey, deleteAfter: keptFor }],
          }
        : {}),
    };
    try {
      const updated =
        b.status === 'report_ready'
          ? await this.bookings
              .findOneAndUpdate(
                { _id: b._id },
                {
                  $set: report,
                  $push: { statusHistory: { status: 'report_ready', at: uploadedAt, note: why } },
                },
                { new: true },
              )
              .exec()
          : await this.step(b, ['sample_collected', 'processing'], 'report_ready', report);
      await this.record(accountId, 'lab.report.upload', updated!, b.status);
      await this.copyToRecords(updated!, file);
      if (updated!.onlinePayment) await this.ledger?.syncBooking(updated!);
      if (firstReport) await this.alerts.reportReady(updated!);
      else await this.alerts.reportUpdated(updated!);
      return (await this.view([updated!]))[0]!;
    } catch (e) {
      // Do not leave a file nobody can reach.
      await this.storage.deletePrivate(stored.key).catch(() => undefined);
      throw e;
    }
  }

  /** The patient's own copy in Records (ADR 0008): only they see it, and they can delete it. */
  private async copyToRecords(b: LabBookingDocument, file: UploadedBlob): Promise<void> {
    const lab = await this.labs.findById(b.labId, { name: 1, cityLabel: 1 }).exec();
    await this.records.saveLabReport({
      userId: b.patientUserId,
      labBookingId: b._id,
      labName: lab?.name ?? 'Lab',
      labCity: lab?.cityLabel ?? '',
      testNames: b.items.map((i) => i.name),
      date: b.date,
      file,
    });
  }

  private async record(
    accountId: string,
    action: string,
    b: LabBookingDocument,
    from: string,
  ): Promise<void> {
    await this.audit.record({
      actorUserId: accountId,
      action,
      entity: 'labBookings',
      entityId: b._id,
      after: { code: b.code, from, to: b.status },
    });
  }
}
