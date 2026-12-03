import {
  AdminBookingCancelRequestSchema,
  AdminBookingCancelResultSchema,
  AdminBookingListQuerySchema,
  AdminBookingPageSchema,
  AdminBookingSchema,
  LAB_ADMIN_REVEAL_FIELDS,
  LabAdminRevealQuerySchema,
  type AdminBooking,
  type AdminBookingCancelResult,
  type AdminBookingPage,
  type AdminBookingRow,
  type AppointmentStatus,
  type LabAdminRevealField,
  type PlatformPermission,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { istDate } from '../common/time/ist';
import { AppConfig } from '../config/app-config.service';
import { AdminViewLog } from '../console-auth/admin-view-log.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { matchesArea, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Doctor } from '../doctors/doctor.schema';
import { maskPhone } from '../labs/lab-admin-bookings.service';
import { dateParam, doctorNameParam, rupeesParam } from '../notifications/message-format';
import { NotificationsService } from '../notifications/notifications.service';
import { Payment } from '../payments/payment.schema';
import { Appointment, STATUS_HISTORY_MAX } from './appointment.schema';
import { RefundRequests } from './refund-requests.service';

type StoredBooking = Appointment & { _id: Types.ObjectId };
type StoredPayment = Payment & { _id: Types.ObjectId };

/** The history note that marks a cancellation made here. The team's reason stays in the audit log. */
export const DOQTO_CANCEL_NOTE = 'cancelled by Doqto';

/** Not started yet: a patient already at the clinic is the clinic's to handle. */
const CANCELLABLE: AppointmentStatus[] = ['pending_payment', 'pending_confirmation', 'confirmed'];

/** The name goes with the phone: both identify who to call. */
const NEEDS: Record<LabAdminRevealField, PlatformPermission> = {
  phone: 'pii.phone',
  name: 'pii.phone',
};

/** Only what a screen shows: visit codes, visit reasons and free text are never read. */
const FIELDS = {
  status: 1,
  date: 1,
  slotStart: 1,
  source: 1,
  doctorId: 1,
  clinicId: 1,
  patientName: 1,
  patientPhone: 1,
  patientUserId: 1,
  bookingFee: 1,
  statusHistory: 1,
  isDemo: 1,
  createdAt: 1,
} as const;

type Shown = ReadonlySet<LabAdminRevealField>;

const isUpcoming = (a: StoredBooking) =>
  CANCELLABLE.includes(a.status) && a.date >= istDate();

const cancelledHere = (a: StoredBooking) =>
  a.status === 'cancelled_by_clinic' &&
  (a.statusHistory ?? []).some((h) => h.note === DOQTO_CANCEL_NOTE);

const isOwed = (p: StoredPayment) => p.status === 'refund_pending' && !p.refund?.id;

/** Money was taken for this payment. */
const wasPaid = (p: StoredPayment) =>
  Boolean(p.gatewayPaymentId) && ['paid', 'refund_pending', 'refunded'].includes(p.status);

/**
 * Doctor bookings for the Doqto team (AD-03). A person limited to zones sees and acts only on
 * bookings at clinics in those zones. The one action cancels an upcoming booking the way the clinic
 * side does (BE-22): the fee goes back in full through `PaymentsService`, whose claim lets only one
 * caller reach the gateway.
 */
@Injectable()
export class AdminBookingsService {
  constructor(
    @InjectModel(Appointment.name) private readonly appointments: Model<Appointment>,
    @InjectModel(Payment.name) private readonly payments: Model<Payment>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(AdminViewLog.name) private readonly viewLogs: Model<AdminViewLog>,
    private readonly refunds: RefundRequests,
    private readonly notifications: NotificationsService,
    private readonly scope: PlatformScopeService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
  ) {}

  async list(rawQuery: unknown, viewer: PlatformUser): Promise<AdminBookingPage> {
    const q = zodCheck(AdminBookingListQuerySchema, rawQuery ?? {});
    const offset = decodeOffset(q.cursor);
    const visible = await this.visibleClinicIds(viewer);
    const scoped: FilterQuery<Appointment> = visible ? { clinicId: { $in: visible } } : {};
    const filter: FilterQuery<Appointment> = {
      ...scoped,
      ...(q.doctorId ? { doctorId: new Types.ObjectId(q.doctorId) } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.day ? { date: q.day } : {}),
    };
    const [rows, total, doctorIds] = await Promise.all([
      this.appointments
        .find(filter, FIELDS)
        .sort({ date: -1, slotStart: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .lean<StoredBooking[]>()
        .exec(),
      this.appointments.countDocuments(filter).exec(),
      this.appointments.distinct('doctorId', scoped).exec(),
    ]);
    const doctors = await this.doctors
      .find({ _id: { $in: doctorIds } }, { name: 1 })
      .sort({ name: 1 })
      .lean()
      .exec();
    return AdminBookingPageSchema.parse({
      items: await this.toRows(rows.slice(0, q.limit), new Set()),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
      doctors: doctors.map((d) => ({ id: d._id.toString(), name: d.name })),
    });
  }

  /**
   * One booking. Name and phone stay masked until this caller asks (`reveal`) and their role may
   * see them. Each field revealed writes one view-log row.
   */
  async one(id: string, viewer: PlatformUser, rawQuery: unknown = {}): Promise<AdminBooking> {
    const query = zodCheck(LabAdminRevealQuerySchema, rawQuery ?? {});
    const booking = await this.visibleBooking(id, viewer);
    const asked = new Set(query.reveal === undefined ? [] : [query.reveal].flat());
    const shown = new Set([...asked].filter((f) => this.may(viewer, NEEDS[f])));
    const at = new Date();
    for (const field of shown) {
      // Logged before the value leaves: a failed write means no reveal.
      await this.viewLogs.create({
        accountId: viewer.id,
        orderId: booking._id.toString(),
        subject: 'appointment',
        field,
        at,
      });
    }
    return this.detail(booking, viewer, shown);
  }

  /**
   * Cancels a stuck upcoming booking. The status moves in one atomic step, so one press wins.
   * Pressing again on a booking cancelled here only finishes what may be left over (a refund never
   * started, a message never queued): both are safe to ask for twice.
   */
  async cancel(
    id: string,
    body: unknown,
    viewer: PlatformUser,
    now = new Date(),
  ): Promise<AdminBookingCancelResult> {
    const { reason } = zodCheck(AdminBookingCancelRequestSchema, body ?? {});
    let booking = await this.visibleBooking(id, viewer);
    let outcome: AdminBookingCancelResult['outcome'] = 'already_cancelled';
    if (!cancelledHere(booking)) {
      if (!isUpcoming(booking)) throw this.notCancellable();
      // Written before anything changes: a failed write means no cancellation.
      await this.audit.record({
        actorUserId: viewer.id,
        action: 'booking.cancel',
        entity: 'appointments',
        entityId: booking._id,
        before: { status: booking.status },
        after: { reason, status: 'cancelled_by_clinic' },
      });
      const updated = await this.appointments
        .findOneAndUpdate(
          { _id: booking._id, status: { $in: CANCELLABLE }, date: { $gte: istDate(now) } },
          {
            $set: {
              status: 'cancelled_by_clinic',
              cancelledAt: now,
              cancelReason: DOQTO_CANCEL_NOTE,
            },
            $unset: { holdExpiresAt: 1, visitCode: 1, visitCodeSealed: 1 },
            $push: {
              statusHistory: {
                $each: [
                  {
                    status: 'cancelled_by_clinic',
                    at: now,
                    by: new Types.ObjectId(viewer.id),
                    note: DOQTO_CANCEL_NOTE,
                  },
                ],
                $slice: -STATUS_HISTORY_MAX,
              },
            },
          },
          { new: true, projection: FIELDS },
        )
        .lean<StoredBooking>()
        .exec();
      if (updated) {
        booking = updated;
        outcome = 'cancelled';
      } else {
        booking = await this.visibleBooking(id, viewer);
        if (!cancelledHere(booking)) throw this.notCancellable();
      }
    }
    // A gateway failure leaves the refund owed; the job and the payments screen retry it.
    await this.refunds.clinicCancelled(booking).catch(() => undefined);
    const payment = await this.paymentOf(booking._id);
    const patientTold = payment && wasPaid(payment) ? await this.tell(booking, payment) : false;
    return AdminBookingCancelResultSchema.parse({
      outcome,
      refund: !payment || !wasPaid(payment)
        ? 'none'
        : payment.status === 'refunded'
          ? 'refunded'
          : payment.refund?.id
            ? 'pending'
            : 'owed',
      patientTold,
      booking: await this.detail(booking, viewer, new Set()),
    });
  }

  /**
   * The clinic-cancellation message, which promises the fee back, so it is only sent when a fee was
   * paid. One per booking however often this is called (dedupe key).
   */
  private async tell(a: StoredBooking, payment: StoredPayment): Promise<boolean> {
    const doctor = await this.doctors.findById(a.doctorId, { name: 1, slug: 1 }).lean().exec();
    const sent = await this.notifications.notify({
      userId: a.patientUserId,
      template: 'appointment_cancelled_by_clinic',
      params: (language) => [
        doctorNameParam(doctor?.name ?? ''),
        dateParam(a.date, language),
        rupeesParam(payment.amount),
        `${this.config.get('WEB_PUBLIC_URL')}/d/${doctor?.slug ?? ''}`,
      ],
      dedupeKey: `cancel:${a._id.toString()}`,
      appointmentId: a._id,
    });
    return Boolean(sent && sent.status !== 'skipped');
  }

  private notCancellable() {
    return new AppException(
      HttpStatus.CONFLICT,
      'CONFLICT',
      'Only an upcoming booking that has not started can be cancelled',
    );
  }

  private may(viewer: PlatformUser, permission: PlatformPermission): boolean {
    return (viewer.permissions ?? []).includes(permission);
  }

  /** The booking, or the same 404 for a missing one and one outside the caller's zones. */
  private async visibleBooking(id: string, viewer: PlatformUser): Promise<StoredBooking> {
    const booking = isValidObjectId(id)
      ? await this.appointments.findById(id, FIELDS).lean<StoredBooking>().exec()
      : null;
    if (booking) {
      const visible = await this.visibleClinicIds(viewer);
      if (!visible || visible.some((c) => c.equals(booking.clinicId))) return booking;
    }
    throw AppException.notFound('Booking not found');
  }

  /** `null` when the person is not limited to zones. */
  private async visibleClinicIds(viewer: PlatformUser): Promise<Types.ObjectId[] | null> {
    if (unrestricted(viewer)) return null;
    const areas = await this.scope.areas(viewer);
    const clinics = await this.clinics.find({}, { unitId: 1, address: 1 }).lean().exec();
    return clinics
      .filter((c) =>
        matchesArea(
          viewer,
          { unitId: c.unitId?.toString(), pincode: c.address?.pincode, city: c.address?.city },
          areas,
        ),
      )
      .map((c) => c._id);
  }

  /** The payment that holds money, or else the latest one started. */
  private async paymentOf(appointmentId: Types.ObjectId): Promise<StoredPayment | null> {
    const all = await this.payments
      .find({ appointmentId })
      .sort({ _id: -1 })
      .lean<StoredPayment[]>()
      .exec();
    return all.find(wasPaid) ?? all[0] ?? null;
  }

  private async toRows(bookings: StoredBooking[], shown: Shown): Promise<AdminBookingRow[]> {
    const [doctors, clinics] = await Promise.all([
      this.doctors
        .find({ _id: { $in: bookings.map((a) => a.doctorId) } }, { name: 1 })
        .lean()
        .exec(),
      this.clinics
        .find({ _id: { $in: bookings.map((a) => a.clinicId) } }, { name: 1 })
        .lean()
        .exec(),
    ]);
    const names = new Map(
      [...doctors, ...clinics].map((d) => [d._id.toString(), d.name] as const),
    );
    return bookings.map((a) => ({
      id: a._id.toString(),
      status: a.status,
      date: a.date,
      slotStart: a.slotStart?.toISOString() ?? null,
      source: a.source,
      doctorName: names.get(a.doctorId.toString()) ?? '',
      clinicName: names.get(a.clinicId.toString()) ?? '',
      patientName: shown.has('name') ? a.patientName : '**',
      patientPhone: shown.has('phone') ? a.patientPhone : maskPhone(a.patientPhone),
      bookingFeePaise: a.bookingFee ?? 0,
      isDemo: a.isDemo ?? false,
    }));
  }

  private async detail(a: StoredBooking, viewer: PlatformUser, shown: Shown): Promise<AdminBooking> {
    const [[row], payment] = await Promise.all([this.toRows([a], shown), this.paymentOf(a._id)]);
    const unfinished = cancelledHere(a) && payment?.status === 'paid' && wasPaid(payment);
    return AdminBookingSchema.parse({
      ...row,
      createdAt: a.createdAt.toISOString(),
      history: (a.statusHistory ?? []).map((h) => ({
        status: h.status,
        at: h.at.toISOString(),
        actor:
          h.note === DOQTO_CANCEL_NOTE
            ? 'doqto'
            : !h.by
              ? 'system'
              : h.by.toString() === a.patientUserId.toString()
                ? 'patient'
                : 'staff',
      })),
      payment: payment
        ? {
            id: this.may(viewer, 'payments.read') ? payment._id.toString() : null,
            status: payment.status,
            owed: isOwed(payment),
            amountPaise: payment.amount,
            refund: payment.refund?.id
              ? { amountPaise: payment.refund.amount, at: payment.refund.at.toISOString() }
              : null,
          }
        : null,
      revealable: LAB_ADMIN_REVEAL_FIELDS.filter((f) => this.may(viewer, NEEDS[f]) && !shown.has(f)),
      cancellable: this.may(viewer, 'orders.cancel') && (isUpcoming(a) || unfinished),
    });
  }
}
