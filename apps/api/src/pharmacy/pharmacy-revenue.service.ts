import {
  PHARMACY_REVENUE_DEFAULT_DAYS,
  PHARMACY_REVENUE_MAX_DAYS,
  PHARMACY_REVENUE_TOP_PRODUCTS,
  PharmacyRevenueQuerySchema,
  pharmacyRevenueDays,
  type PharmacyRevenue,
  type PharmacyRevenueCategory,
  type PharmacyRevenueGranularity,
  type PharmacyRevenuePeriod,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyLedgerEntry, type LedgerType } from './pharmacy-ledger.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { istDay } from './pharmacy-invoice-math';
import { PharmacyOrder } from './pharmacy-order.schema';
import { pharmacyScope } from './pharmacy-scope';
import { PharmacyCategory, PharmacyProduct } from './pharmacy.schema';

/** Revenue is for the owner and a manager: `shopSettings` is theirs, a pharmacist has no such permission. */
const REVENUE_NEED = ['shopSettings'] as const;

const IST = 'Asia/Kolkata';
/** The most distinct products read to build the category split. */
const PRODUCTS_MAX = 2000;

const DAY_MS = 86_400_000;

/** `2026-11-28` plus `n` days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The IST day that starts the period `day` is in: the day, its Monday, or the 1st of its month. */
export function periodStart(day: string, granularity: PharmacyRevenueGranularity): string {
  if (granularity === 'day') return day;
  if (granularity === 'month') return `${day.slice(0, 7)}-01`;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** The instant an IST day starts. */
const startOf = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

const oneDecimal = (n: number): number => Math.round(n * 10) / 10;

interface Tally {
  orders: number;
  sale: number;
  fee: number;
  commission: number;
  refunds: number;
}
const empty = (): Tally => ({ orders: 0, sale: 0, fee: 0, commission: 0, refunds: 0 });

const toPeriod = (start: string, t: Tally): PharmacyRevenuePeriod => ({
  start,
  orders: t.orders,
  deliveredSalesPaise: t.sale,
  commissionPaise: t.commission,
  refundsPaise: t.refunds,
  netPaise: t.sale - t.commission - t.refunds,
  deliveryFeesPaise: t.fee,
});

/**
 * The shop's revenue (PH-61): sales, commission and what Doqto owes it, from the ledger (PH-60), by
 * IST day, week or month. Delivered sales, commission and delivery fees are counted on the day of
 * delivery (the ledger's `eligibleAt`), refunds on the day they were processed. Owner and manager
 * only. Nothing here reads or returns a patient, an address or a phone.
 */
@Injectable()
export class PharmacyRevenueService {
  constructor(
    @InjectModel(PharmacyLedgerEntry.name) private readonly ledger: Model<PharmacyLedgerEntry>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    private readonly ledgerService: PharmacyLedgerService,
    private readonly workspaces: WorkspacesService,
  ) {}

  async revenue(
    accountId: string,
    unitId: string,
    rawQuery: unknown,
    now: Date = new Date(),
  ): Promise<PharmacyRevenue> {
    const q = zodCheck(PharmacyRevenueQuerySchema, rawQuery);
    await pharmacyScope(this.workspaces, accountId, unitId, REVENUE_NEED);
    const to = q.to ?? istDay(now);
    const from = q.from ?? addDays(to, -(PHARMACY_REVENUE_DEFAULT_DAYS - 1));
    // The defaults can still make a range the schema could not see whole.
    zodCheck(PharmacyRevenueQuerySchema, { from, to, granularity: q.granularity });
    const days = pharmacyRevenueDays(from, to);
    if (days < 1 || days > PHARMACY_REVENUE_MAX_DAYS) {
      zodCheck(PharmacyRevenueQuerySchema, { from, to });
    }
    return this.build(new Types.ObjectId(unitId), from, to, q.granularity);
  }

  private async build(
    unit: Types.ObjectId,
    from: string,
    to: string,
    granularity: PharmacyRevenueGranularity,
  ): Promise<PharmacyRevenue> {
    const start = startOf(from);
    const end = startOf(addDays(to, 1));
    const byDay = (field: string) => ({
      $dateToString: { format: '%Y-%m-%d', date: field, timezone: IST },
    });

    const [delivered, refunded, notDelivered, payable, payableWithFees] = await Promise.all([
      this.ledger
        .aggregate<{ _id: { type: LedgerType; day: string }; total: number; n: number }>([
          {
            $match: {
              unitId: unit,
              type: { $in: ['sale', 'delivery_fee', 'commission'] },
              eligibleAt: { $gte: start, $lt: end },
            },
          },
          {
            $group: {
              _id: { type: '$type', day: byDay('$eligibleAt') },
              total: { $sum: '$amountPaise' },
              n: { $sum: 1 },
            },
          },
        ])
        .exec(),
      this.ledger
        .aggregate<{ _id: { day: string }; total: number; fee: number }>([
          {
            $match: {
              unitId: unit,
              type: 'refund',
              eligibleAt: { $ne: null },
              at: { $gte: start, $lt: end },
            },
          },
          {
            $group: {
              _id: { day: byDay('$at') },
              total: { $sum: '$amountPaise' },
              fee: { $sum: { $ifNull: ['$meta.feePaise', 0] } },
            },
          },
        ])
        .exec(),
      this.ledger
        .aggregate<{ _id: { orderId: Types.ObjectId; type: LedgerType }; total: number }>([
          { $match: { unitId: unit, eligibleAt: null } },
          {
            $group: {
              _id: { orderId: '$orderId', type: '$type' },
              total: { $sum: '$amountPaise' },
            },
          },
        ])
        .exec(),
      this.ledgerService.balanceEligible(unit),
      this.ledgerService.balanceEligible(unit, { includeDeliveryFee: true }),
    ]);

    // Every period of the range, empty ones as zeros.
    const tallies = new Map<string, Tally>();
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const key = periodStart(day, granularity);
      if (!tallies.has(key)) tallies.set(key, empty());
    }
    const tally = (day: string) => tallies.get(periodStart(day, granularity))!;
    for (const r of delivered) {
      const t = tally(r._id.day);
      if (r._id.type === 'sale') {
        t.sale += r.total;
        t.orders += r.n;
      } else if (r._id.type === 'delivery_fee') t.fee += r.total;
      else t.commission += -r.total;
    }
    // A refund of a delivered order is the shop's, except the part that gives back the delivery fee.
    for (const r of refunded) {
      const t = tally(r._id.day);
      t.refunds += -r.total - r.fee;
      t.fee -= r.fee;
    }

    const periods = [...tallies.entries()].map(([s, t]) => toPeriod(s, t));
    const sum = periods.reduce(
      (n, p) => ({
        orders: n.orders + p.orders,
        deliveredSalesPaise: n.deliveredSalesPaise + p.deliveredSalesPaise,
        commissionPaise: n.commissionPaise + p.commissionPaise,
        refundsPaise: n.refundsPaise + p.refundsPaise,
        netPaise: n.netPaise + p.netPaise,
        deliveryFeesPaise: n.deliveryFeesPaise + p.deliveryFeesPaise,
      }),
      {
        orders: 0,
        deliveredSalesPaise: 0,
        commissionPaise: 0,
        refundsPaise: 0,
        netPaise: 0,
        deliveryFeesPaise: 0,
      },
    );

    const awaiting = this.awaiting(notDelivered);
    const { topProducts, categories } = await this.productsSold(unit, start, end);
    const ended = await this.endedOrders(unit, start, end, sum.orders);

    return {
      from,
      to,
      granularity,
      periods,
      totals: {
        ...sum,
        averageOrderPaise: sum.orders === 0 ? 0 : Math.round(sum.deliveredSalesPaise / sum.orders),
      },
      awaitingDelivery: awaiting,
      payableNowPaise: payable,
      payableNowWithDeliveryFeesPaise: payableWithFees,
      topProducts,
      categories,
      ended,
    };
  }

  /**
   * Paid orders not delivered yet. Per order: refunds take back the items first and the fee last, so
   * a cancelled and refunded order counts for nothing, and one on its way counts what is left.
   */
  private awaiting(
    rows: { _id: { orderId: Types.ObjectId; type: LedgerType }; total: number }[],
  ): PharmacyRevenue['awaitingDelivery'] {
    const byOrder = new Map<string, { sale: number; fee: number; refund: number }>();
    for (const r of rows) {
      const key = r._id.orderId.toHexString();
      const o = byOrder.get(key) ?? { sale: 0, fee: 0, refund: 0 };
      if (r._id.type === 'sale') o.sale += r.total;
      else if (r._id.type === 'delivery_fee') o.fee += r.total;
      else if (r._id.type === 'refund') o.refund += r.total;
      byOrder.set(key, o);
    }
    let salesPaise = 0;
    let deliveryFeesPaise = 0;
    for (const o of byOrder.values()) {
      const items = o.sale + o.refund; // refunds are negative
      salesPaise += Math.max(0, items);
      deliveryFeesPaise += Math.max(0, o.fee + Math.min(0, items));
    }
    return { salesPaise, deliveryFeesPaise };
  }

  /** Top products and the category split, from the line snapshots of orders delivered in the range. */
  private async productsSold(
    unit: Types.ObjectId,
    start: Date,
    end: Date,
  ): Promise<Pick<PharmacyRevenue, 'topProducts' | 'categories'>> {
    const rows = await this.orders
      .aggregate<{ _id: Types.ObjectId; name: string; qty: number; sales: number }>([
        {
          $match: {
            unitId: unit,
            status: { $in: ['delivered', 'picked_up'] },
            statusHistory: {
              $elemMatch: { status: { $in: ['delivered', 'picked_up'] }, at: { $gte: start, $lt: end } },
            },
          },
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: '$items.productId',
            name: { $first: '$items.name' },
            qty: { $sum: '$items.qty' },
            sales: { $sum: '$items.linePaise' },
          },
        },
        { $sort: { sales: -1, _id: 1 } },
        { $limit: PRODUCTS_MAX },
      ])
      .exec();

    const topProducts = rows.slice(0, PHARMACY_REVENUE_TOP_PRODUCTS).map((r) => ({
      productId: r._id.toHexString(),
      name: r.name,
      qty: r.qty,
      salesPaise: r.sales,
    }));

    const catOf = new Map(
      (
        await this.products
          .find({ _id: { $in: rows.map((r) => r._id) } }, { categoryId: 1 })
          .lean()
          .exec()
      ).map((p) => [p._id.toHexString(), p.categoryId?.toHexString() ?? null]),
    );
    const names = new Map(
      (await this.categories.find({ unitId: unit }, { name: 1 }).lean().exec()).map((c) => [
        c._id.toHexString(),
        c.name,
      ]),
    );
    const split = new Map<string | null, PharmacyRevenueCategory>();
    for (const r of rows) {
      const id = catOf.get(r._id.toHexString()) ?? null;
      const cur = split.get(id) ?? {
        categoryId: id,
        name: id ? (names.get(id) ?? null) : null,
        qty: 0,
        salesPaise: 0,
      };
      cur.qty += r.qty;
      cur.salesPaise += r.sales;
      split.set(id, cur);
    }
    const categories = [...split.values()].sort(
      (a, b) => b.salesPaise - a.salesPaise || (a.name ?? '').localeCompare(b.name ?? ''),
    );
    return { topProducts, categories };
  }

  /** Paid orders that ended without delivery in the range (the day they ended). */
  private async endedOrders(
    unit: Types.ObjectId,
    start: Date,
    end: Date,
    deliveredOrders: number,
  ): Promise<PharmacyRevenue['ended']> {
    const count = (status: 'rejected' | 'cancelled' | 'expired') =>
      this.orders
        .countDocuments({
          unitId: unit,
          status,
          'payment.paymentId': { $ne: null },
          statusHistory: { $elemMatch: { status, at: { $gte: start, $lt: end } } },
        })
        .exec();
    const [rejected, cancelled, expired] = await Promise.all([
      count('rejected'),
      count('cancelled'),
      count('expired'),
    ]);
    const total = rejected + cancelled + expired;
    const all = total + deliveredOrders;
    return {
      rejected,
      cancelled,
      expired,
      total,
      ratePercent: all === 0 ? 0 : oneDecimal((total / all) * 100),
    };
  }
}
