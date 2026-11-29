import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../integrations';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';

export interface RefundOutcome {
  key: string;
  amountPaise: number;
  /** `pending` means the gateway has it and will confirm by webhook. */
  status: 'pending' | 'processed';
  refundId: string | null;
}

/** The key of the refund of the whole payment. */
export const FULL_REFUND_KEY = 'full';

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

/**
 * Refunds of pharmacy orders (PH-44), through the same `PaymentProvider` as appointments. One
 * refund is identified by `(order, key)`: asking again with the same key returns the first answer
 * and never reaches the gateway twice (the gateway call carries the same idempotency key too). The
 * amount is reserved on the order *before* the gateway is called, in one conditional update, so
 * two refunds in parallel can never add up to more than was paid. Nothing here logs amounts,
 * payment ids or order contents.
 */
@Injectable()
export class PharmacyRefundService {
  private readonly logger = new Logger(PharmacyRefundService.name);

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() private readonly ledger?: PharmacyLedgerService,
    @Optional() private readonly notifications?: PharmacyNotificationsService,
  ) {}

  /**
   * Refunds `amountPaise` (default: everything not refunded yet) of a paid order. `key` names the
   * refund (default `full`); use a different key per partial refund (PH-51). Returns `null` when
   * the gateway could not be reached: the money is still owed and `retryOwed` picks it up.
   * Throws `CONFLICT` for an order with no captured payment or an amount above what is left.
   */
  async refund(
    order: Pick<PharmacyOrderDocument, '_id'>,
    opts: { reason: string; amountPaise?: number; key?: string },
  ): Promise<RefundOutcome | null> {
    const key = opts.key ?? FULL_REFUND_KEY;
    const fresh = await this.orders.findById(order._id).exec();
    if (!fresh) throw AppException.notFound('Order not found');
    const pay = fresh.payment;
    if (!pay.paymentId || !['paid', 'refund_pending', 'refunded'].includes(pay.status)) {
      throw conflict('There is no captured payment to refund');
    }
    const refunds = pay.refunds ?? [];
    let entry = refunds.find((r) => r.key === key);

    if (!entry) {
      const left = pay.amountPaise - (pay.refundRequestedPaise ?? 0);
      const amount = opts.amountPaise ?? left;
      if (!Number.isInteger(amount) || amount <= 0) throw conflict('Nothing left to refund');
      if (amount > left) throw conflict('A refund cannot be more than what was paid');
      // Reserve the amount and the key atomically; losing means someone else got there first.
      const reserved = await this.orders
        .findOneAndUpdate(
          {
            _id: fresh._id,
            'payment.refunds.key': { $ne: key },
            'payment.refundRequestedPaise': { $lte: pay.amountPaise - amount },
          },
          {
            $inc: { 'payment.refundRequestedPaise': amount },
            $push: {
              'payment.refunds': {
                key,
                amountPaise: amount,
                reason: opts.reason,
                status: 'requested',
                refundId: null,
                at: new Date(),
              },
            },
          },
          { new: true },
        )
        .exec();
      if (!reserved) {
        const again = await this.orders.findById(fresh._id).exec();
        entry = again?.payment.refunds?.find((r) => r.key === key);
        if (!entry) throw conflict('A refund cannot be more than what was paid');
      } else {
        entry = reserved.payment.refunds.find((r) => r.key === key);
      }
    }
    if (!entry) throw conflict('Refund could not be recorded');
    if (entry.status !== 'requested') return this.outcome(entry);

    // The gateway call. The same key reaches the gateway every time, so a repeat cannot pay twice.
    let result;
    try {
      result = await this.provider.refund({
        paymentId: pay.paymentId,
        amountPaise: entry.amountPaise,
        reason: opts.reason,
        idempotencyKey: `pharmacy-refund:${fresh._id.toHexString()}:${key}`,
      });
    } catch (e) {
      this.logger.error(
        `Refund for order ${fresh.number} failed: ${e instanceof Error ? e.name : 'error'}`,
      );
      // The money is owed. The reservation stays so the retry job finishes the same refund.
      await this.orders
        .updateOne(
          { _id: fresh._id, 'payment.status': 'paid' },
          { $set: { 'payment.status': 'refund_pending' } },
        )
        .exec();
      return null;
    }
    const processed = result.status === 'processed';
    const done = await this.orders
      .findOneAndUpdate(
        { _id: fresh._id, 'payment.refunds': { $elemMatch: { key, status: 'requested' } } },
        {
          $set: {
            'payment.refunds.$.status': processed ? 'processed' : 'pending',
            'payment.refunds.$.refundId': result.refundId,
          },
          ...(processed ? { $inc: { 'payment.refundedPaise': result.amountPaise } } : {}),
        },
        { new: true },
      )
      .exec();
    const current = done ?? (await this.orders.findById(fresh._id).exec());
    if (current) await this.settleStatus(current);
    if (current && processed) await this.ledger?.syncOrder(current); // the refund entry (PH-60)
    // Tell the patient the money is on its way (PH-54), once per refund.
    if (current) await this.notifications?.onRefund(current, key, result.amountPaise);
    return {
      key,
      amountPaise: result.amountPaise,
      status: processed ? 'processed' : 'pending',
      refundId: result.refundId,
    };
  }

  /** `payment.status` follows the money: `refunded` once everything paid is back, else `refund_pending` while a refund is open. */
  private async settleStatus(order: PharmacyOrderDocument): Promise<void> {
    const pay = order.payment;
    let next: 'refunded' | 'refund_pending' | null = null;
    if (pay.refundedPaise >= pay.amountPaise) next = 'refunded';
    else if (pay.refundRequestedPaise >= pay.amountPaise) next = 'refund_pending';
    if (next && pay.status !== next) {
      await this.orders
        .updateOne(
          { _id: order._id, 'payment.status': { $in: ['paid', 'refund_pending'] } },
          { $set: { 'payment.status': next } },
        )
        .exec();
    }
  }

  /** A paid order that just ended: refund everything, quietly (a failure is retried by the job). */
  async refundWhole(order: Pick<PharmacyOrderDocument, '_id'>, reason: string): Promise<void> {
    try {
      await this.refund(order, { reason });
    } catch (e) {
      if (!(e instanceof AppException)) this.logger.error('Refund of an ended order failed');
    }
  }

  /** `refund.processed` from the gateway: marks the matching refund done once. */
  async refundProcessed(paymentId: string, refundId: string, amountPaise: number): Promise<void> {
    const order = await this.orders.findOne({ 'payment.paymentId': paymentId }).exec();
    if (!order) return;
    const known = order.payment.refunds?.find((r) => r.refundId === refundId);
    const open =
      known ??
      order.payment.refunds?.find((r) => r.status !== 'processed' && r.amountPaise === amountPaise);
    if (!open || open.status === 'processed') return;
    const done = await this.orders
      .findOneAndUpdate(
        {
          _id: order._id,
          'payment.refunds': { $elemMatch: { key: open.key, status: { $ne: 'processed' } } },
        },
        {
          $set: { 'payment.refunds.$.status': 'processed', 'payment.refunds.$.refundId': refundId },
          $inc: { 'payment.refundedPaise': open.amountPaise },
        },
        { new: true },
      )
      .exec();
    if (done) await this.settleStatus(done);
    if (done) await this.ledger?.syncOrder(done); // the refund entry (PH-60)
  }

  /** Job: refunds the gateway could not take earlier (the order ended regardless). Returns how many it finished. */
  async retryOwed(limit = 50): Promise<number> {
    const owed = await this.orders
      .find({
        'payment.status': 'refund_pending',
        'payment.refunds': { $elemMatch: { status: 'requested' } },
      })
      .limit(limit)
      .exec();
    const noRefundYet = await this.orders
      .find({ 'payment.status': 'refund_pending', 'payment.refunds.0': { $exists: false } })
      .limit(limit)
      .exec();
    let done = 0;
    for (const order of [...owed, ...noRefundYet]) {
      const open = order.payment.refunds?.find((r) => r.status === 'requested');
      const result = await this.refund(order, {
        reason: open?.reason ?? 'retry',
        key: open?.key,
      }).catch(() => null);
      if (result) done += 1;
    }
    return done;
  }

  private outcome(e: {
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
}
