import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { LEDGER_TYPES, PharmacyLedgerEntry, type LedgerType } from './pharmacy-ledger.schema';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyShop } from './pharmacy.schema';

/** The percent of the items subtotal Doqto keeps when a shop has none set (D5). */
export const DEFAULT_COMMISSION_PERCENT = 0;

export interface LedgerSums {
  sale: number;
  delivery_fee: number;
  commission: number;
  refund: number;
  /** The four added up. */
  net: number;
}

/** `amount * percent / 100`, rounded to the paisa. */
export const commissionOf = (itemsPaise: number, percent: number): number =>
  Math.round((itemsPaise * percent) / 100);

/** A deduction as a signed amount; zero stays `0` (never `-0`). */
const deduction = (paise: number): number => (paise === 0 ? 0 : -paise);

const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;

/**
 * The money ledger of pharmacy orders (PH-60). Entries are derived from the order itself, so
 * `syncOrder` is the one writer: call it after any change that moves money and it writes whatever
 * the order's state implies and was not written yet, nothing else. It is safe to call twice, in
 * parallel, or late (a missed call is repaired by the next one):
 *
 * - `sale` (items subtotal, GST included) and `delivery_fee`: once the order has a captured
 *   payment. A zero fee writes no entry.
 * - `commission` (negative): when the order is `delivered`, the shop's percent at that moment of
 *   the items subtotal, the percent kept in `meta`. A 0% shop gets a zero entry, so the percent in
 *   force is on record for every delivered order. Refunds after delivery do not change it.
 * - `refund` (negative): for each refund the gateway has processed, keyed by the refund's key, so
 *   a partial refund and a retry of the same key never double up.
 * - `eligibleAt`: set on every entry of a `delivered` order (the shop is paid after delivery) and
 *   on refunds that arrive later. An order that never delivers is never eligible: its sale and
 *   refund cancel out.
 *
 * Whether `delivery_fee` belongs to the shop is an open owner point, so `balanceEligible` leaves it
 * out unless asked. No patient, address or medicine data is ever written.
 */
@Injectable()
export class PharmacyLedgerService {
  private readonly logger = new Logger(PharmacyLedgerService.name);

  constructor(
    @InjectModel(PharmacyLedgerEntry.name) private readonly ledger: Model<PharmacyLedgerEntry>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
  ) {}

  /** For PH-50: call after Doqto delivery marks an order `delivered`. Same as `syncOrder`. */
  onDelivered(order: Pick<PharmacyOrderDocument, '_id'>): Promise<void> {
    return this.syncOrder(order);
  }

  /** Brings the ledger of one order in step with the order. Never throws: a failure is logged by number. */
  async syncOrder(order: Pick<PharmacyOrderDocument, '_id'>): Promise<void> {
    let number = order._id.toHexString();
    try {
      // A fresh read: the caller's copy may be older than the change that made it call us.
      const o = await this.orders.findById(order._id).exec();
      if (!o) return;
      number = o.number;
      const pay = o.payment;
      const base = { unitId: o.unitId, orderId: o._id, orderNumber: o.number };

      // A COD order has no gateway payment id: its cash is recorded at delivery (`paid`, PH-101).
      if (
        (pay.paymentId || pay.method === 'cod') &&
        ['paid', 'refund_pending', 'refunded'].includes(pay.status)
      ) {
        const at = pay.paidAt ?? new Date();
        await this.put(base, 'sale', 'sale', o.bill.itemsPaise, at, {
          gstIncludedPaise: o.bill.gstIncludedPaise,
        });
        if (o.bill.deliveryFeePaise > 0) {
          await this.put(base, 'delivery_fee', 'fee', o.bill.deliveryFeePaise, at, {});
        }
      }

      // A delivered order, or a picked-up pickup order, is complete: commission and eligibility.
      const deliveredAt =
        o.status === 'delivered' || o.status === 'picked_up'
          ? ([...o.statusHistory].reverse().find((h) => h.status === o.status)?.at ?? new Date())
          : null;
      if (deliveredAt) {
        const shop = await this.shops
          .findOne({ unitId: o.unitId }, { commissionPercent: 1 })
          .lean()
          .exec();
        const percent = shop?.commissionPercent ?? DEFAULT_COMMISSION_PERCENT;
        await this.put(
          base,
          'commission',
          'commission',
          deduction(commissionOf(o.bill.itemsPaise, percent)),
          deliveredAt,
          {
            percent,
            itemsPaise: o.bill.itemsPaise,
          },
        );
      }

      // A refund takes back the items first and the delivery fee last. `feePaise` is the part of this
      // refund that is the fee, so the shop's side (which leaves the fee out) can leave it out too.
      let refundedSoFar = 0;
      const processed = (pay.refunds ?? [])
        .filter((r) => r.status === 'processed')
        .sort((a, b) => a.at.getTime() - b.at.getTime());
      for (const r of processed) {
        const feeBefore = Math.max(0, refundedSoFar - o.bill.itemsPaise);
        refundedSoFar += r.amountPaise;
        const feePaise = Math.max(0, refundedSoFar - o.bill.itemsPaise) - feeBefore;
        await this.put(base, 'refund', r.key, -r.amountPaise, r.at, { feePaise });
      }

      // A COD order's money is the shop's to be paid only once its cash is confirmed deposited.
      const eligibleAt = o.cod ? (o.cod.depositedAt ?? null) : deliveredAt;
      if (deliveredAt && eligibleAt) {
        await this.ledger
          .updateMany({ orderId: o._id, eligibleAt: null }, { $set: { eligibleAt } })
          .exec();
      }
    } catch {
      this.logger.error(`Could not write the ledger of order ${number}`);
    }
  }

  private async put(
    base: { unitId: Types.ObjectId; orderId: Types.ObjectId; orderNumber: string },
    type: LedgerType,
    key: string,
    amountPaise: number,
    at: Date,
    meta: Record<string, number>,
  ): Promise<void> {
    try {
      await this.ledger
        .updateOne(
          { orderId: base.orderId, type, key },
          {
            $setOnInsert: {
              ...base,
              type,
              key,
              amountPaise,
              at,
              meta,
              eligibleAt: null,
              settlementId: null,
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (e) {
      // Two writers inserted the same entry at once: the unique index let one win, which is what we want.
      if (!isDuplicate(e)) throw e;
    }
  }

  // ---- Reads (for revenue and settlements, PH-61 and PH-62) -----------------------------------------

  /** Every entry of one order, oldest first. */
  entriesFor(orderId: string | Types.ObjectId): Promise<PharmacyLedgerEntry[]> {
    return this.ledger
      .find({ orderId: new Types.ObjectId(String(orderId)) })
      .sort({ at: 1, type: 1, key: 1 })
      .lean()
      .exec();
  }

  /** Totals by type of a shop's entries with `from <= at < to`. */
  async sumFor(unitId: string | Types.ObjectId, from: Date, to: Date): Promise<LedgerSums> {
    const rows = await this.ledger
      .aggregate<{ _id: LedgerType; total: number }>([
        { $match: { unitId: new Types.ObjectId(String(unitId)), at: { $gte: from, $lt: to } } },
        { $group: { _id: '$type', total: { $sum: '$amountPaise' } } },
      ])
      .exec();
    const sums: LedgerSums = { sale: 0, delivery_fee: 0, commission: 0, refund: 0, net: 0 };
    for (const r of rows) sums[r._id] = r.total;
    sums.net = LEDGER_TYPES.reduce((n, t) => n + sums[t], 0);
    return sums;
  }

  /**
   * What Doqto owes the shop and has not settled: sale + commission + refund of entries marked
   * eligible (delivered orders, and refunds after them) and not in a statement yet. The delivery
   * fee is left out unless `includeDeliveryFee` (who gets it is still to be decided).
   */
  async balanceEligible(
    unitId: string | Types.ObjectId,
    opts: { includeDeliveryFee?: boolean } = {},
  ): Promise<number> {
    const types: LedgerType[] = ['sale', 'commission', 'refund'];
    if (opts.includeDeliveryFee) types.push('delivery_fee');
    const rows = await this.ledger
      .aggregate<{ total: number }>([
        {
          $match: {
            unitId: new Types.ObjectId(String(unitId)),
            eligibleAt: { $ne: null },
            settlementId: null,
            type: { $in: types },
          },
        },
        {
          $group: {
            _id: null,
            total: {
              $sum: opts.includeDeliveryFee
                ? '$amountPaise'
                : // Without the fee, the fee part of a refund is not the shop's either.
                  { $add: ['$amountPaise', { $ifNull: ['$meta.feePaise', 0] }] },
            },
          },
        },
      ])
      .exec();
    return rows[0]?.total ?? 0;
  }
}
