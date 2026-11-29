import {
  ENDPOINTS,
  PharmacyRevenueSchema,
  type PharmacyRevenue,
  type PharmacyRevenueGranularity,
  type PharmacyRevenuePeriod,
} from '@doqto/shared';
import { apiRequest } from '../api';
import { addDaysTo, startOfPeriod } from './pharmacy-revenue-periods';

export interface RevenueQuery {
  from: string;
  to: string;
  granularity: PharmacyRevenueGranularity;
}

/** What the dashboard needs from the server. Real and mock both implement it. */
export interface PharmacyRevenueClient {
  get(unitId: string, query: RevenueQuery): Promise<PharmacyRevenue>;
}

export const pharmacyRevenueKey = (unitId: string) =>
  ['console', 'pharmacy', 'revenue', unitId] as const;

/** Talks to the real API (PH-61). */
export const realPharmacyRevenueClient: PharmacyRevenueClient = {
  get: (unitId, q) => {
    const params = new URLSearchParams({ from: q.from, to: q.to, granularity: q.granularity });
    return apiRequest(`${ENDPOINTS.consolePharmacy.revenue(unitId)}?${params.toString()}`, {
      schema: PharmacyRevenueSchema,
    });
  },
};

// ---- Mock ------------------------------------------------------------------------------------

/** A small stable number from a day, so the same day always has the same mock sales. */
function seed(day: string): number {
  let h = 0;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return h;
}

export interface MockRevenueOptions {
  delayMs?: number;
  /** A shop with no orders at all. */
  empty?: boolean;
}

const PRODUCTS = [
  ['Paracetamol 500 mg', 'Pain relief'],
  ['Cough syrup', 'Cold and cough'],
  ['Vitamin C 500 mg', 'Vitamins'],
  ['ORS powder', 'Diabetes care'],
  ['Digital thermometer', 'Devices'],
  ['Baby lotion', 'Baby care'],
  ['Ashwagandha', 'Ayurveda'],
  ['Hand sanitiser', 'Personal care'],
  ['Glucometer strips', 'Diabetes care'],
  ['Crepe bandage', 'Devices'],
  ['Calcium 500', 'Vitamins'],
  ['Nasal drops', 'Cold and cough'],
] as const;

const oid = (n: number) => (n + 0x9000).toString(16).padStart(24, '0');

/**
 * An in-memory shop revenue that answers like `GET .../pharmacy/revenue` (PH-61): the same shape,
 * every period of the range, zeros for empty days, commission at 10%. Sales depend only on the day.
 */
export function createMockPharmacyRevenueClient(
  options: MockRevenueOptions = {},
): PharmacyRevenueClient {
  const delay = options.delayMs ?? 250;
  return {
    async get(_unitId, q) {
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      const days: string[] = [];
      for (let d = q.from; d <= q.to; d = addDaysTo(d, 1)) days.push(d);

      const byPeriod = new Map<string, PharmacyRevenuePeriod>();
      for (const day of days) {
        const key = startOfPeriod(day, q.granularity);
        const p =
          byPeriod.get(key) ??
          ({
            start: key,
            orders: 0,
            deliveredSalesPaise: 0,
            commissionPaise: 0,
            refundsPaise: 0,
            netPaise: 0,
            deliveryFeesPaise: 0,
          } satisfies PharmacyRevenuePeriod);
        const s = seed(day);
        // Every sixth day has no orders, so the chart shows a gap.
        const orders = options.empty || s % 6 === 0 ? 0 : (s % 7) + 1;
        const sales = orders * (18000 + (s % 5) * 2500);
        const commission = Math.round(sales * 0.1);
        const refunds = orders > 0 && s % 11 === 0 ? 4500 : 0;
        p.orders += orders;
        p.deliveredSalesPaise += sales;
        p.commissionPaise += commission;
        p.refundsPaise += refunds;
        p.netPaise += sales - commission - refunds;
        p.deliveryFeesPaise += orders * 2000;
        byPeriod.set(key, p);
      }
      const periods = [...byPeriod.values()];
      const totals = periods.reduce(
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

      const sold = options.empty
        ? []
        : PRODUCTS.map(([name, category], i) => {
            const qty = Math.max(1, Math.round(totals.orders * (12 - i) * 0.12));
            return { i, name, category, qty, sales: qty * (4000 + i * 700) };
          });
      sold.sort((a, b) => b.sales - a.sales);
      const split = new Map<string, { qty: number; sales: number }>();
      for (const s of sold) {
        const cur = split.get(s.category) ?? { qty: 0, sales: 0 };
        split.set(s.category, { qty: cur.qty + s.qty, sales: cur.sales + s.sales });
      }
      const ended = options.empty
        ? { rejected: 0, cancelled: 0, expired: 0 }
        : { rejected: 2, cancelled: 3, expired: 1 };
      const endedTotal = ended.rejected + ended.cancelled + ended.expired;
      const all = endedTotal + totals.orders;

      return PharmacyRevenueSchema.parse({
        from: q.from,
        to: q.to,
        granularity: q.granularity,
        periods,
        totals: {
          ...totals,
          averageOrderPaise:
            totals.orders === 0 ? 0 : Math.round(totals.deliveredSalesPaise / totals.orders),
        },
        awaitingDelivery: options.empty
          ? { salesPaise: 0, deliveryFeesPaise: 0 }
          : { salesPaise: 41500, deliveryFeesPaise: 4000 },
        payableNowPaise: totals.netPaise,
        payableNowWithDeliveryFeesPaise: totals.netPaise + totals.deliveryFeesPaise,
        topProducts: sold.slice(0, 10).map((s) => ({
          productId: oid(s.i),
          name: s.name,
          qty: s.qty,
          salesPaise: s.sales,
        })),
        categories: [...split.entries()]
          .sort((a, b) => b[1].sales - a[1].sales)
          .map(([name, v], i) => ({
            categoryId: oid(100 + i),
            name,
            qty: v.qty,
            salesPaise: v.sales,
          })),
        ended: {
          ...ended,
          total: endedTotal,
          ratePercent: all === 0 ? 0 : Math.round((endedTotal / all) * 1000) / 10,
        },
      });
    },
  };
}

let mock: PharmacyRevenueClient | undefined;

/** The revenue client. Mock until PH-61 is in use: set `NEXT_PUBLIC_PHARMACY_REVENUE_API=real`. */
export function getPharmacyRevenueClient(): PharmacyRevenueClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_REVENUE_API === 'real') return realPharmacyRevenueClient;
  mock ??= createMockPharmacyRevenueClient();
  return mock;
}
