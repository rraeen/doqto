/**
 * Pharmacy, revenue for the shop (contract 6.32.0, PH-61). Owner and manager only. Money is integer
 * paise; days are IST days (`YYYY-MM-DD`). Doqto collects the money (D4) and keeps a per-shop
 * commission, default 0% (D5), so the shop sees sales, commission and what Doqto owes it.
 *
 * Every figure is a sum of the shop's ledger entries (`pharmacyLedger`): "delivered" things are
 * counted on the day the order was delivered (the shop is paid after delivery), refunds on the day
 * they were processed. All the amounts here are positive magnitudes: `commissionPaise` and
 * `refundsPaise` are what is taken off, `netPaise` is sales minus both. Delivery fees are shown on
 * their own and are not in any net: who gets them is still an open owner point.
 * There is no patient, address or medicine name anywhere in these shapes.
 */
import { z } from 'zod';
import { IST_DATE_REGEX, ObjectIdSchema, PaiseSchema } from './common';

export const PHARMACY_REVENUE_MAX_DAYS = 400;
export const PHARMACY_REVENUE_DEFAULT_DAYS = 30;
export const PHARMACY_REVENUE_TOP_PRODUCTS = 10;

export const PHARMACY_REVENUE_GRANULARITIES = ['day', 'week', 'month'] as const;
export const PharmacyRevenueGranularitySchema = z.enum(PHARMACY_REVENUE_GRANULARITIES);
export type PharmacyRevenueGranularity = z.infer<typeof PharmacyRevenueGranularitySchema>;

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

/** Whole days from `from` to `to`, both counted (`2026-11-01` to `2026-11-01` is 1). */
export function pharmacyRevenueDays(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

/**
 * `GET /console/workspaces/:id/pharmacy/revenue?from=&to=&granularity=`. `to` defaults to today
 * and `from` to 29 days before it. The range is at most `PHARMACY_REVENUE_MAX_DAYS` days.
 * `week` starts on Monday, `month` on the 1st.
 */
export const PharmacyRevenueQuerySchema = z
  .object({
    from: istDate.optional(),
    to: istDate.optional(),
    granularity: PharmacyRevenueGranularitySchema.default('day'),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.from && q.to) {
      const days = pharmacyRevenueDays(q.from, q.to);
      if (days < 1) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: '`to` is before `from`' });
      } else if (days > PHARMACY_REVENUE_MAX_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `The range can be at most ${PHARMACY_REVENUE_MAX_DAYS} days`,
        });
      }
    }
  });
export type PharmacyRevenueQuery = z.input<typeof PharmacyRevenueQuerySchema>;

const money = {
  /** Orders delivered in the period. */
  orders: z.number().int().nonnegative(),
  /** What delivered orders sold for (items, GST included). */
  deliveredSalesPaise: PaiseSchema,
  /** Taken off for Doqto's commission on those orders. */
  commissionPaise: PaiseSchema,
  /**
   * Refunds processed in the period on delivered orders, without the part that gave back the
   * delivery fee (a refund takes back the items first, the fee last).
   */
  refundsPaise: PaiseSchema,
  /** `deliveredSalesPaise - commissionPaise - refundsPaise`: what the shop earns. Can be negative. */
  netPaise: z.number().int(),
  /** Delivery fees of the delivered orders, less any refunded: separate, in no net. */
  deliveryFeesPaise: z.number().int(),
};

export const PharmacyRevenuePeriodSchema = z.object({
  /** The IST day the period starts: the day, the Monday, or the 1st of the month. */
  start: istDate,
  ...money,
});
export type PharmacyRevenuePeriod = z.infer<typeof PharmacyRevenuePeriodSchema>;

export const PharmacyRevenueProductSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  qty: z.number().int().nonnegative(),
  salesPaise: PaiseSchema,
});
export type PharmacyRevenueProduct = z.infer<typeof PharmacyRevenueProductSchema>;

export const PharmacyRevenueCategorySchema = z.object({
  /** `null` for products with no category. */
  categoryId: ObjectIdSchema.nullable(),
  name: z.string().nullable(),
  qty: z.number().int().nonnegative(),
  salesPaise: PaiseSchema,
});
export type PharmacyRevenueCategory = z.infer<typeof PharmacyRevenueCategorySchema>;

export const PharmacyRevenueSchema = z.object({
  from: istDate,
  to: istDate,
  granularity: PharmacyRevenueGranularitySchema,
  /** Every period of the range, empty ones as zeros. */
  periods: z.array(PharmacyRevenuePeriodSchema),
  /** The periods added up. */
  totals: z.object({
    ...money,
    /** `deliveredSalesPaise / orders`, rounded; 0 with no orders. */
    averageOrderPaise: PaiseSchema,
  }),
  /**
   * Paid but not delivered yet, as of now (not limited to the range): sales minus refunds of orders
   * still on their way, so cancelled and refunded orders count for nothing. Fees on their own.
   */
  awaitingDelivery: z.object({
    salesPaise: PaiseSchema,
    deliveryFeesPaise: PaiseSchema,
  }),
  /**
   * What Doqto owes the shop and has not settled, as of now (all delivered orders, whatever the
   * range): sales, commission and refunds. The delivery fee is in the second figure only.
   */
  payableNowPaise: z.number().int(),
  payableNowWithDeliveryFeesPaise: z.number().int(),
  /** Top 10 by sales, from delivered orders in the range. */
  topProducts: z.array(PharmacyRevenueProductSchema).max(PHARMACY_REVENUE_TOP_PRODUCTS),
  /** All of the range's delivered sales by category, biggest first. */
  categories: z.array(PharmacyRevenueCategorySchema),
  /** Paid orders that ended without delivery, in the range (the day they ended). */
  ended: z.object({
    rejected: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    /** `total / (total + delivered orders)` in percent, one decimal; 0 with no orders. */
    ratePercent: z.number().min(0).max(100),
  }),
});
export type PharmacyRevenue = z.infer<typeof PharmacyRevenueSchema>;
