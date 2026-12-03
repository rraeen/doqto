import { PHARMACY_PAYMENT_WINDOW_MINUTES, PHARMACY_SHOP_RESPONSE_MINUTES } from '@doqto/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';

/** Orders handled in one run, oldest first. The next run picks up the rest. */
export const EXPIRY_BATCH = 100;

export interface ExpiryResult {
  /** Moved to `expired` by this run (stock given back, a paid order refunded). */
  expired: number;
  /** Left alone: someone else moved the order first, or it was not overdue when read again. */
  skipped: number;
  /** Could not be expired (logged by order number only); the next run tries again. */
  failed: number;
}

const stamp = (o: PharmacyOrderDocument): Date => (o as unknown as { createdAt: Date }).createdAt;

/**
 * When a shop must have answered a paid order by (PH-45): `PHARMACY_SHOP_RESPONSE_MINUTES` after
 * the payment (or after the order was made, if no payment time is recorded). The same rule as the
 * `respondBy` the shop sees.
 */
export function respondDeadline(o: PharmacyOrderDocument): Date {
  const from = o.payment.paidAt ?? stamp(o);
  return new Date(from.getTime() + PHARMACY_SHOP_RESPONSE_MINUTES * 60_000);
}

/**
 * When an unpaid order must have been paid by: its own window (AD-06), else
 * `PHARMACY_PAYMENT_WINDOW_MINUTES` (15, the contract constant; the plan's 30 minutes is
 * superseded), after the order was made. The same limit `retry` (pay again) uses.
 */
export function paymentDeadline(o: PharmacyOrderDocument): Date {
  const minutes = o.payment.windowMinutes ?? PHARMACY_PAYMENT_WINDOW_MINUTES;
  return new Date(stamp(o).getTime() + minutes * 60_000);
}

/** Orders whose `paymentDeadline` has come, as a query. */
const unpaidPast = (now: Date) => ({
  status: 'payment_pending',
  $expr: {
    $lte: [
      {
        $add: [
          '$createdAt',
          {
            $multiply: [
              { $ifNull: ['$payment.windowMinutes', PHARMACY_PAYMENT_WINDOW_MINUTES] },
              60_000,
            ],
          },
        ],
      },
      now,
    ],
  },
});

/**
 * The jobs that end orders nobody acted on (PH-45): a paid `placed` order the shop did not answer
 * in time, and a `payment_pending` order that was not paid in time. Both go through
 * `PharmacyOrdersService.release(order, 'expired', 'system')`, which moves the status once
 * (a conditional update on the status that was read), gives the stock back once and starts the
 * refund of a paid order.
 *
 * Safe to run twice, or in two instances at once: every order is read fresh, checked again, and
 * moved only if it is still in the status read. The loser gets `CONFLICT` and skips the order, so
 * nothing is restocked or refunded twice. A payment that arrives after expiry is recorded and
 * refunded by the payment webhook path and never reopens the order. Only order numbers are logged.
 */
@Injectable()
export class PharmacyExpiryService {
  private readonly logger = new Logger(PharmacyExpiryService.name);

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    private readonly ordersService: PharmacyOrdersService,
  ) {}

  /** Paid orders the shop did not answer within the response window. */
  expireUnanswered(now: Date = new Date(), limit = EXPIRY_BATCH): Promise<ExpiryResult> {
    const cutoff = new Date(now.getTime() - PHARMACY_SHOP_RESPONSE_MINUTES * 60_000);
    return this.run(
      {
        status: 'placed',
        $or: [
          { 'payment.paidAt': { $lte: cutoff } },
          { 'payment.paidAt': null, createdAt: { $lte: cutoff } },
        ],
      },
      { 'payment.paidAt': 1, createdAt: 1 },
      limit,
      'The shop did not answer in time',
      (o) => o.status === 'placed' && respondDeadline(o).getTime() <= now.getTime(),
    );
  }

  /** Orders still unpaid after the payment window. */
  expireUnpaid(now: Date = new Date(), limit = EXPIRY_BATCH): Promise<ExpiryResult> {
    return this.run(
      unpaidPast(now),
      { createdAt: 1 },
      limit,
      'The payment was not completed in time',
      (o) => o.status === 'payment_pending' && paymentDeadline(o).getTime() <= now.getTime(),
    );
  }

  private async run(
    filter: Record<string, unknown>,
    sort: Record<string, 1>,
    limit: number,
    note: string,
    stillOverdue: (o: PharmacyOrderDocument) => boolean,
  ): Promise<ExpiryResult> {
    const result: ExpiryResult = { expired: 0, skipped: 0, failed: 0 };
    const candidates = await this.orders
      .find(filter, { _id: 1 })
      .sort(sort)
      .limit(limit)
      .lean()
      .exec();
    for (const c of candidates) {
      let number = c._id.toHexString();
      try {
        // A fresh read: the list above may be stale, and another run may have moved the order.
        const fresh = await this.ordersService.byId(c._id.toHexString());
        number = fresh.number;
        if (!stillOverdue(fresh)) {
          result.skipped += 1;
          continue;
        }
        await this.ordersService.release(fresh, 'expired', 'system', note);
        result.expired += 1;
      } catch (e) {
        if (e instanceof AppException && (e.code === 'CONFLICT' || e.code === 'NOT_FOUND')) {
          // Moved by someone else between our read and our write: theirs stands.
          result.skipped += 1;
        } else {
          result.failed += 1;
          this.logger.error(
            `Could not expire order ${number}: ${e instanceof Error ? e.name : 'error'}`,
          );
        }
      }
    }
    return result;
  }
}
