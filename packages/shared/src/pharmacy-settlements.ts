/**
 * Pharmacy, settlements (contract 6.34.0, PH-62). Doqto collects all the money online (D4) and pays
 * the shop after delivery, weekly and by hand at first. A statement collects, for one shop, the
 * ledger entries that became payable (an order delivered, or a refund after delivery) and have not
 * been settled yet, up to the end of a period. Commission is the shop's percentage, default 0% (D5).
 *
 * All amounts are integer paise. `commissionPaise` and `refundsPaise` are positive magnitudes: what
 * is taken off. `netPaise = grossPaise - commissionPaise - refundsPaise` and may be negative: a
 * refund after a statement was settled comes off the next one. Whether the shop is paid the delivery
 * fee is an open owner point: it is shown on its own (`deliveryFeesPaise`) and is in no net.
 * No statement names a patient, an address or a medicine.
 */
import { z } from 'zod';
import {
  CursorQuerySchema,
  IST_DATE_REGEX,
  IsoDateTimeSchema,
  ObjectIdSchema,
  PaiseSchema,
  pageSchema,
} from './common';

export const PHARMACY_SETTLEMENT_STATUSES = ['pending', 'paid'] as const;
export const PharmacySettlementStatusSchema = z.enum(PHARMACY_SETTLEMENT_STATUSES);
export type PharmacySettlementStatus = z.infer<typeof PharmacySettlementStatusSchema>;

/** The payout reference the admin writes when the transfer is made: the bank's own reference. */
export const PHARMACY_SETTLEMENT_REFERENCE_REGEX = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{2,63}$/;

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

/** One statement, as the shop and Doqto staff see it. */
export const PharmacySettlementSchema = z.object({
  id: ObjectIdSchema,
  /** `ST/<shop code>/<period end>`, for example `ST/A1B2C3/2026-11-29`. */
  number: z.string(),
  /** The first IST day the statement covers (what was payable since the last statement). */
  periodFrom: istDate,
  /** The last IST day: everything payable before the end of this day is in. */
  periodTo: istDate,
  status: PharmacySettlementStatusSchema,
  /** Sales of the delivered orders on it (GST included). */
  grossPaise: PaiseSchema,
  /** Taken off for Doqto's commission. */
  commissionPaise: PaiseSchema,
  /** Refunds on delivered orders, which also covers refunds made after an earlier statement was settled. */
  refundsPaise: PaiseSchema,
  /** Delivery fees, less any refunded. Information only: in no net. */
  deliveryFeesPaise: z.number().int(),
  /** What Doqto pays the shop. Never negative on a statement that was made (see `PharmacySettlementResult`). */
  netPaise: z.number().int(),
  orderCount: z.number().int().nonnegative(),
  generatedAt: IsoDateTimeSchema,
  paidAt: IsoDateTimeSchema.nullable(),
  /** The payout reference, once paid. */
  reference: z.string().nullable(),
});
export type PharmacySettlement = z.infer<typeof PharmacySettlementSchema>;

/** For Doqto staff: the shop as well. */
export const AdminPharmacySettlementSchema = PharmacySettlementSchema.extend({
  unitId: ObjectIdSchema,
  shopName: z.string(),
});
export type AdminPharmacySettlement = z.infer<typeof AdminPharmacySettlementSchema>;

/** One ledger entry on a statement: the order number, what it is and the amount. Nothing else. */
export const PharmacySettlementLineSchema = z.object({
  orderNumber: z.string(),
  type: z.enum(['sale', 'delivery_fee', 'commission', 'refund']),
  /** Signed: a sale is positive, a commission or a refund negative. */
  amountPaise: z.number().int(),
  at: IsoDateTimeSchema,
});
export type PharmacySettlementLine = z.infer<typeof PharmacySettlementLineSchema>;

export const PharmacySettlementDetailSchema = PharmacySettlementSchema.extend({
  lines: z.array(PharmacySettlementLineSchema),
});
export type PharmacySettlementDetail = z.infer<typeof PharmacySettlementDetailSchema>;

export const AdminPharmacySettlementDetailSchema = AdminPharmacySettlementSchema.extend({
  lines: z.array(PharmacySettlementLineSchema),
});
export type AdminPharmacySettlementDetail = z.infer<typeof AdminPharmacySettlementDetailSchema>;

/** `GET /console/workspaces/:id/pharmacy/settlements` (newest first). */
export const PharmacySettlementListSchema = pageSchema(PharmacySettlementSchema).extend({
  /**
   * What Doqto owes the shop now and has not put on a statement: delivered, unsettled. It can be
   * negative (a refund after the last statement waits for the next sales), which is shown, not hidden.
   */
  payableNowPaise: z.number().int(),
});
export type PharmacySettlementList = z.infer<typeof PharmacySettlementListSchema>;

/** `GET /platform/pharmacy-settlements?status=&unitId=&from=&to=&cursor=&limit=` (`from`, `to` bound `periodTo`). */
export const AdminPharmacySettlementsQuerySchema = CursorQuerySchema.extend({
  status: PharmacySettlementStatusSchema.optional(),
  unitId: ObjectIdSchema.optional(),
  from: istDate.optional(),
  to: istDate.optional(),
}).strict();
export type AdminPharmacySettlementsQuery = z.input<typeof AdminPharmacySettlementsQuerySchema>;

export const AdminPharmacySettlementListSchema = pageSchema(AdminPharmacySettlementSchema).extend({
  total: z.number().int().nonnegative(),
});
export type AdminPharmacySettlementList = z.infer<typeof AdminPharmacySettlementListSchema>;

/** `POST /platform/pharmacy-settlements/generate`: one shop for a period. */
export const GeneratePharmacySettlementRequestSchema = z
  .object({ unitId: ObjectIdSchema, periodTo: istDate })
  .strict();
export type GeneratePharmacySettlementRequest = z.infer<
  typeof GeneratePharmacySettlementRequestSchema
>;

/** `POST /platform/pharmacy-settlements/generate-all`: every shop for a period (for example the week). */
export const GenerateAllPharmacySettlementsRequestSchema = z.object({ periodTo: istDate }).strict();
export type GenerateAllPharmacySettlementsRequest = z.infer<
  typeof GenerateAllPharmacySettlementsRequestSchema
>;

/**
 * What a run did for one shop:
 * - `created`: a statement was made (`settlement` is it).
 * - `exists`: this period already has a statement (`settlement` is it); nothing changed.
 * - `nothing`: nothing was payable before the end of the period.
 * - `carried_forward`: what was payable comes to less than nothing (a refund after the last
 *   statement), so no statement is made and the amount (`netPaise`, negative) waits for the next
 *   sales. It is shown in `payableNowPaise` and in this result, never dropped.
 */
export const PHARMACY_SETTLEMENT_RUN_STATUSES = [
  'created',
  'exists',
  'nothing',
  'carried_forward',
] as const;
export const PharmacySettlementResultSchema = z.object({
  unitId: ObjectIdSchema,
  shopName: z.string(),
  status: z.enum(PHARMACY_SETTLEMENT_RUN_STATUSES),
  settlement: AdminPharmacySettlementSchema.nullable(),
  /** What the run found payable (negative when carried forward); 0 when there was nothing. */
  netPaise: z.number().int(),
});
export type PharmacySettlementResult = z.infer<typeof PharmacySettlementResultSchema>;

export const GenerateAllPharmacySettlementsResultSchema = z.object({
  periodTo: istDate,
  created: z.number().int().nonnegative(),
  exists: z.number().int().nonnegative(),
  nothing: z.number().int().nonnegative(),
  carriedForward: z.number().int().nonnegative(),
  /** Every shop that had something (a statement, or an amount carried forward). Shops with nothing are only counted. */
  items: z.array(PharmacySettlementResultSchema),
});
export type GenerateAllPharmacySettlementsResult = z.infer<
  typeof GenerateAllPharmacySettlementsResultSchema
>;

/** `POST /platform/pharmacy-settlements/:id/pay`: the transfer was made. The same reference again changes nothing. */
export const MarkPharmacySettlementPaidRequestSchema = z
  .object({
    reference: z
      .string()
      .trim()
      .regex(
        PHARMACY_SETTLEMENT_REFERENCE_REGEX,
        'A reference is 3 to 64 letters, digits, spaces and . _ / -',
      ),
  })
  .strict();
export type MarkPharmacySettlementPaidRequest = z.infer<
  typeof MarkPharmacySettlementPaidRequestSchema
>;

/** `GET .../settlements?status=` for the payout CSV: a bank file of pending statements (net above 0). */
export const PHARMACY_SETTLEMENT_EXPORT_COLUMNS = [
  'Statement',
  'Shop',
  'Period from',
  'Period to',
  'Orders',
  'Gross',
  'Commission',
  'Refunds',
  'Net payable',
  'Status',
  'Reference',
] as const;
