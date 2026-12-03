import type { LabOnlinePaymentStatus, LabRefundReason } from '@doqto/shared';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../integrations';
import { FULL_REFUND_KEY, type RefundOutcome } from '../pharmacy/pharmacy-refund.service';
import { LabLedgerService } from './lab-ledger.service';
import { LabBooking, type LabBookingDocument } from './lab.schema';

/** How long one caller may hold a refund's gateway call before another may try. */
const CALL_LEASE_MS = 60_000;

/** Statuses of a payment that has money on it to give back. */
const REFUNDABLE: LabOnlinePaymentStatus[] = ['paid', 'refund_pending', 'refunded'];

/**
 * Refunds of online lab payments (LB-36), the pharmacy refund design (`PharmacyRefundService`,
 * PH-44) on the same `PaymentProvider`. A lab booking is only ever refunded in full, so a booking
 * has at most one refund, keyed `full`. The amount is reserved on the booking in one conditional
 * update *before* the gateway is called, so two calls at once can never refund more than was paid,
 * and the gateway gets the same idempotency key every time. A gateway that cannot be reached leaves
 * the refund `requested` and the payment `refund_pending`; `retryOwed` (a job) finishes it, and the
 * `refund.processed` webhook closes a refund the gateway accepted as pending. The booking's status
 * change never waits on any of this. Every step is audited; nothing logs amounts or payment ids.
 */
@Injectable()
export class LabRefundService {
  private readonly logger = new Logger(LabRefundService.name);

  constructor(
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly audit: AuditService,
    /** The money ledger (LB-37): a processed refund is one entry. Optional for older unit tests. */
    @Optional() private readonly ledger?: LabLedgerService,
  ) {}

  /**
   * Gives the whole online payment back. Safe to call for any booking and any number of times:
   * `null` when there is no captured payment, or when the gateway could not be reached (the job
   * retries). Never throws for a gateway or race problem, so the caller's status change stands.
   * `actorId` is who caused it (the lab member, the patient); the patient when not given.
   */
  async refundWhole(
    booking: Pick<LabBookingDocument, '_id'> | Types.ObjectId | string,
    reason: LabRefundReason,
    actorId?: string,
  ): Promise<RefundOutcome | null> {
    try {
      return await this.refund(idOf(booking), reason, actorId);
    } catch (e) {
      this.logger.error(`Lab refund failed: ${e instanceof Error ? e.name : 'error'}`);
      return null;
    }
  }

  private async refund(
    id: Types.ObjectId,
    reason: LabRefundReason,
    actorId?: string,
  ): Promise<RefundOutcome | null> {
    const key = FULL_REFUND_KEY;
    const fresh = await this.bookings.findById(id).exec();
    const pay = fresh?.onlinePayment;
    if (!fresh || !pay?.paymentId || !REFUNDABLE.includes(pay.status)) return null;
    let entry = pay.refunds?.find((r) => r.key === key);

    if (!entry) {
      const amount = pay.amountPaise - (pay.refundRequestedPaise ?? 0);
      if (amount <= 0) return null;
      // Reserve the amount and the key at once; losing means another call got there first.
      const reserved = await this.bookings
        .findOneAndUpdate(
          {
            _id: fresh._id,
            'onlinePayment.refunds.key': { $ne: key },
            'onlinePayment.refundRequestedPaise': { $in: [0, null] },
          },
          {
            $set: { 'onlinePayment.refundRequestedPaise': amount },
            $push: {
              'onlinePayment.refunds': {
                key,
                amountPaise: amount,
                reason,
                status: 'requested',
                refundId: null,
                at: new Date(),
                processedAt: null,
                callingUntil: null,
              },
            },
          },
          { new: true },
        )
        .exec();
      const after = reserved ?? (await this.bookings.findById(fresh._id).exec());
      entry = after?.onlinePayment?.refunds?.find((r) => r.key === key);
      if (!entry) return null;
    }
    if (entry.status !== 'requested') return outcome(entry);

    // One caller at a time talks to the gateway for this refund; a crashed one frees it after a minute.
    const now = new Date();
    const claimed = await this.bookings
      .updateOne(
        {
          _id: fresh._id,
          'onlinePayment.refunds': {
            $elemMatch: {
              key,
              status: 'requested',
              $or: [{ callingUntil: null }, { callingUntil: { $lt: now } }],
            },
          },
        },
        { $set: { 'onlinePayment.refunds.$.callingUntil': new Date(now.getTime() + CALL_LEASE_MS) } },
      )
      .exec();
    if (claimed.modifiedCount !== 1) return outcome(entry);

    const from = pay.status;
    let result;
    try {
      result = await this.provider.refund({
        paymentId: pay.paymentId,
        amountPaise: entry.amountPaise,
        reason: entry.reason,
        idempotencyKey: `lab-refund:${fresh._id.toHexString()}:${key}`,
      });
    } catch (e) {
      this.logger.error(
        `Refund for lab booking ${fresh.code} failed: ${e instanceof Error ? e.name : 'error'}`,
      );
      // Still owed. The reservation stays, so the retry finishes this same refund.
      await this.bookings
        .updateOne(
          { _id: fresh._id, 'onlinePayment.refunds.key': key },
          {
            $set: {
              'onlinePayment.status': 'refund_pending',
              'onlinePayment.refunds.$.callingUntil': null,
            },
          },
        )
        .exec();
      await this.record(fresh, 'lab.booking.refund_failed', from, 'refund_pending', entry, actorId);
      return null;
    }
    const processed = result.status === 'processed';
    const done = await this.bookings
      .findOneAndUpdate(
        {
          _id: fresh._id,
          'onlinePayment.refunds': { $elemMatch: { key, status: 'requested' } },
        },
        {
          $set: {
            'onlinePayment.refunds.$.status': processed ? 'processed' : 'pending',
            'onlinePayment.refunds.$.refundId': result.refundId,
            'onlinePayment.refunds.$.callingUntil': null,
            ...(processed ? { 'onlinePayment.refunds.$.processedAt': new Date() } : {}),
            'onlinePayment.status': processed ? 'refunded' : 'refund_pending',
          },
          ...(processed ? { $inc: { 'onlinePayment.refundedPaise': entry.amountPaise } } : {}),
        },
        { new: true },
      )
      .exec();
    if (done) {
      const to = done.onlinePayment!.status;
      await this.record(done, 'lab.booking.refund', from, to, entry, actorId);
      if (processed) await this.ledger?.syncBooking(done);
    }
    const latest = done ?? (await this.bookings.findById(fresh._id).exec());
    const last = latest?.onlinePayment?.refunds?.find((r) => r.key === key);
    return last ? outcome(last) : null;
  }

  /** `refund.processed` from the gateway. Returns false when the payment is not a lab booking's. */
  async refundProcessed(paymentId: string, refundId: string, amountPaise: number): Promise<boolean> {
    const b = await this.bookings.findOne({ 'onlinePayment.paymentId': paymentId }).exec();
    if (!b) return false;
    const refunds = b.onlinePayment?.refunds ?? [];
    const open =
      refunds.find((r) => r.refundId === refundId) ??
      refunds.find((r) => r.status !== 'processed' && r.amountPaise === amountPaise);
    if (!open || open.status === 'processed') return true;
    const done = await this.bookings
      .findOneAndUpdate(
        {
          _id: b._id,
          'onlinePayment.refunds': { $elemMatch: { key: open.key, status: { $ne: 'processed' } } },
        },
        {
          $set: {
            'onlinePayment.refunds.$.status': 'processed',
            'onlinePayment.refunds.$.refundId': refundId,
            'onlinePayment.refunds.$.processedAt': new Date(),
            'onlinePayment.status': 'refunded',
          },
          $inc: { 'onlinePayment.refundedPaise': open.amountPaise },
        },
        { new: true },
      )
      .exec();
    if (done) {
      const from = b.onlinePayment!.status;
      await this.record(done, 'lab.booking.refund_processed', from, 'refunded', open);
      await this.ledger?.syncBooking(done);
    }
    return true;
  }

  /** Job: refunds the gateway could not take earlier. Returns how many it finished. */
  async retryOwed(limit = 50): Promise<number> {
    const owed = await this.bookings
      .find({
        'onlinePayment.status': 'refund_pending',
        'onlinePayment.refunds': { $elemMatch: { status: 'requested' } },
      })
      .limit(limit)
      .exec();
    let done = 0;
    for (const b of owed) {
      const open = b.onlinePayment!.refunds.find((r) => r.status === 'requested')!;
      if (await this.refundWhole(b, open.reason)) done += 1;
    }
    return done;
  }

  private async record(
    b: LabBookingDocument,
    action: string,
    from: string,
    to: string,
    entry: { reason: LabRefundReason; amountPaise: number },
    actorId?: string,
  ): Promise<void> {
    await this.audit
      .record({
        actorUserId: actorId ?? b.patientUserId.toHexString(),
        action,
        entity: 'labBookings',
        entityId: b._id,
        after: { code: b.code, from, to, reason: entry.reason, amountPaise: entry.amountPaise },
      })
      .catch(() => this.logger.error('Lab refund audit write failed'));
  }
}

function idOf(b: Pick<LabBookingDocument, '_id'> | Types.ObjectId | string): Types.ObjectId {
  if (typeof b === 'string') {
    if (!isValidObjectId(b)) throw new Error('bad booking id');
    return new Types.ObjectId(b);
  }
  return b instanceof Types.ObjectId ? b : (b._id as Types.ObjectId);
}

function outcome(e: {
  key: string;
  amountPaise: number;
  status: 'requested' | 'pending' | 'processed';
  refundId: string | null;
}): RefundOutcome {
  return {
    key: e.key,
    amountPaise: e.amountPaise,
    status: e.status === 'processed' ? 'processed' : 'pending',
    refundId: e.refundId ?? null,
  };
}
