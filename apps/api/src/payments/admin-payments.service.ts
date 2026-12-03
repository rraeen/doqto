import {
  AdminPaymentDetailSchema,
  AdminPaymentListQuerySchema,
  AdminPaymentPageSchema,
  AdminRefundRetryRequestSchema,
  AdminRefundRetryResultSchema,
  type AdminPaymentDetail,
  type AdminPaymentPage,
  type AdminPaymentRow,
  type AdminRefundRetryResult,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type PipelineStage } from 'mongoose';
import { Appointment } from '../appointments/appointment.schema';
import { AuditService } from '../audit/audit.service';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { istDayRange } from '../common/time/ist';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { matchesArea, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Doctor } from '../doctors/doctor.schema';
import { Payment } from './payment.schema';
import { PaymentsService, REFUND_CLAIM_MS } from './payments.service';

type StoredPayment = Payment & { _id: Types.ObjectId };

/** A refund is due and the gateway has not given us a refund for it. */
const isOwed = (p: Pick<Payment, 'status' | 'refund'>) =>
  p.status === 'refund_pending' && !p.refund?.id;

const isSending = (p: Pick<Payment, 'refundClaimedAt'>) =>
  Boolean(p.refundClaimedAt && p.refundClaimedAt.getTime() > Date.now() - REFUND_CLAIM_MS);

const hasRefund = { $gt: ['$refund.id', null] };
const owedExpr = { $and: [{ $eq: ['$status', 'refund_pending'] }, { $not: [hasRefund] }] };
const sumWhen = (condition: unknown, value: unknown) => ({
  $sum: { $cond: [condition, value, 0] },
});

const NO_TOTALS = {
  count: 0,
  collectedPaise: 0,
  refundedPaise: 0,
  refundAtGatewayPaise: 0,
  owedPaise: 0,
  owedCount: 0,
};

/**
 * Appointment payments for the Doqto team (AD-04). A person limited to zones sees only payments
 * for bookings at clinics in those zones. Patient details are never read into a response. The one
 * action, retrying an owed refund, goes through `PaymentsService` like the job does.
 */
@Injectable()
export class AdminPaymentsService {
  constructor(
    @InjectModel(Payment.name) private readonly payments: Model<Payment>,
    @InjectModel(Appointment.name) private readonly appointments: Model<Appointment>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    private readonly refunds: PaymentsService,
    private readonly scope: PlatformScopeService,
    private readonly audit: AuditService,
  ) {}

  async list(rawQuery: unknown, viewer: PlatformUser): Promise<AdminPaymentPage> {
    const q = zodCheck(AdminPaymentListQuerySchema, rawQuery ?? {});
    const offset = decodeOffset(q.cursor);
    const match: Record<string, unknown> = {};
    if (q.status) match.status = q.status;
    if (q.day) {
      const { start, end } = istDayRange(q.day);
      match.createdAt = { $gte: start, $lt: end };
    }
    const pipeline: PipelineStage[] = [{ $match: match }];
    const visible = await this.visibleClinicIds(viewer);
    if (visible) {
      pipeline.push(
        {
          $lookup: {
            from: this.appointments.collection.name,
            localField: 'appointmentId',
            foreignField: '_id',
            as: 'booking',
          },
        },
        { $match: { 'booking.clinicId': { $in: visible } } },
      );
    }
    const [found] = await this.payments
      .aggregate<{
        rows: StoredPayment[];
        totals: (typeof NO_TOTALS & { _id: null })[];
      }>([
        ...pipeline,
        {
          $facet: {
            rows: [
              { $addFields: { owedFirst: { $cond: [owedExpr, 1, 0] } } },
              { $sort: { owedFirst: -1, createdAt: -1, _id: -1 } },
              { $skip: offset },
              { $limit: q.limit + 1 },
            ],
            totals: [
              {
                $group: {
                  _id: null,
                  count: { $sum: 1 },
                  collectedPaise: sumWhen(
                    { $in: ['$status', ['paid', 'refund_pending', 'refunded']] },
                    '$amount',
                  ),
                  refundedPaise: sumWhen({ $eq: ['$status', 'refunded'] }, '$refund.amount'),
                  refundAtGatewayPaise: sumWhen(
                    { $and: [{ $eq: ['$status', 'refund_pending'] }, hasRefund] },
                    '$refund.amount',
                  ),
                  owedPaise: sumWhen(owedExpr, '$amount'),
                  owedCount: sumWhen(owedExpr, 1),
                },
              },
            ],
          },
        },
      ])
      .exec();
    const rows = found?.rows ?? [];
    const { _id, ...totals } = found?.totals[0] ?? { _id: null, ...NO_TOTALS };
    void _id;
    return AdminPaymentPageSchema.parse({
      items: await this.toRows(rows.slice(0, q.limit)),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      totals,
    });
  }

  async one(id: string, viewer: PlatformUser): Promise<AdminPaymentDetail> {
    return this.detail(await this.visiblePayment(id, viewer), viewer);
  }

  /**
   * Sends an owed refund to the gateway again. It never starts a refund that is not owed, never
   * takes an amount from the caller, and a second press (or the job running at the same moment)
   * sends nothing: `PaymentsService` lets one caller through.
   */
  async retryRefund(
    id: string,
    body: unknown,
    viewer: PlatformUser,
  ): Promise<AdminRefundRetryResult> {
    const { reason } = zodCheck(AdminRefundRetryRequestSchema, body ?? {});
    const payment = await this.visiblePayment(id, viewer);
    if (!isOwed(payment) && !payment.refund?.id) {
      throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'No refund is owed on this payment');
    }
    // Written before the gateway is touched: a failed write means no attempt.
    await this.audit.record({
      actorUserId: viewer.id,
      action: 'payment.refund.retry',
      entity: 'payments',
      entityId: payment._id,
      before: { status: payment.status },
      after: { reason, amountPaise: payment.amount },
    });
    const sent = isOwed(payment) ? await this.refunds.retryOwedRefund(payment) : null;
    const now = await this.visiblePayment(id, viewer);
    const outcome = sent
      ? now.status === 'refunded'
        ? 'refunded'
        : 'pending'
      : now.refund?.id
        ? 'already_requested'
        : isSending(now)
          ? 'in_progress'
          : 'failed';
    return AdminRefundRetryResultSchema.parse({ outcome, payment: await this.detail(now, viewer) });
  }

  /** The payment, or the same 404 for a missing one and one outside the caller's zones. */
  private async visiblePayment(id: string, viewer: PlatformUser): Promise<StoredPayment> {
    const payment = isValidObjectId(id)
      ? await this.payments.findById(id).lean<StoredPayment>().exec()
      : null;
    if (payment) {
      const visible = await this.visibleClinicIds(viewer);
      if (
        !visible ||
        (await this.appointments.exists({ _id: payment.appointmentId, clinicId: { $in: visible } }))
      ) {
        return payment;
      }
    }
    throw AppException.notFound('Payment not found');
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

  private async toRows(payments: StoredPayment[]): Promise<AdminPaymentRow[]> {
    const bookings = await this.appointments
      .find(
        { _id: { $in: payments.map((p) => p.appointmentId) } },
        { date: 1, status: 1, doctorId: 1, clinicId: 1 },
      )
      .lean()
      .exec();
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
    const byId = <T extends { _id: Types.ObjectId }>(list: T[]) =>
      new Map(list.map((d) => [d._id.toString(), d]));
    const booking = byId(bookings);
    const doctor = byId(doctors);
    const clinic = byId(clinics);
    return payments.map((p) => {
      const a = booking.get(p.appointmentId.toString());
      return {
        id: p._id.toString(),
        status: p.status,
        owed: isOwed(p),
        gateway: p.gateway,
        amountPaise: p.amount,
        refundedPaise: p.status === 'refunded' ? (p.refund?.amount ?? 0) : 0,
        createdAt: p.createdAt.toISOString(),
        appointmentDate: a?.date ?? null,
        doctorName: (a && doctor.get(a.doctorId.toString())?.name) ?? '',
        clinicName: (a && clinic.get(a.clinicId.toString())?.name) ?? '',
        isDemo: p.isDemo ?? false,
      };
    });
  }

  private async detail(p: StoredPayment, viewer: PlatformUser): Promise<AdminPaymentDetail> {
    const may = (viewer.permissions ?? []).includes('settlements.manage');
    const [[row], a] = await Promise.all([
      this.toRows([p]),
      this.appointments.findById(p.appointmentId, { status: 1 }).lean().exec(),
    ]);
    const owed = isOwed(p);
    const sending = owed && isSending(p);
    return AdminPaymentDetailSchema.parse({
      ...row,
      currency: p.currency ?? 'INR',
      appointmentId: p.appointmentId.toString(),
      appointmentStatus: a?.status ?? null,
      gatewayOrderId: p.gatewayOrderId,
      gatewayPaymentId: p.gatewayPaymentId ?? null,
      signatureVerified: p.signatureVerified ?? false,
      refundOwedReason: owed ? (p.refundOwedReason ?? null) : null,
      refund: p.refund?.id
        ? {
            id: p.refund.id,
            amountPaise: p.refund.amount,
            reason: p.refund.reason,
            at: p.refund.at.toISOString(),
          }
        : null,
      retryable: may && owed && !sending && Boolean(a) && Boolean(p.gatewayPaymentId),
      retryInProgress: sending,
    });
  }
}
