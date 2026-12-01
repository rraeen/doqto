/**
 * Pharmacy, cash on delivery reconciliation (contract 6.40.0, PH-101). The Doqto delivery person
 * collects cash at the door, records it when marking the order delivered, and hands the cash in to
 * Doqto. An admin reconciles it per staff member per day. A COD order's money reaches the shop's
 * settlement only once its cash is confirmed deposited. Staff are shown by id and display name only.
 */
import { z } from 'zod';
import { IST_DATE_REGEX, IsoDateTimeSchema, ObjectIdSchema, PaiseSchema } from './common';

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

/** A bank or receipt reference the admin writes when the cash is received. */
export const PHARMACY_CASH_REFERENCE_REGEX = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{2,63}$/;

/** `GET /platform/pharmacy-cash?date=YYYY-MM-DD` (the IST day; today by default). */
export const PharmacyCashQuerySchema = z.object({ date: istDate.optional() }).strict();
export type PharmacyCashQuery = z.infer<typeof PharmacyCashQuerySchema>;

/** One staff member's cash for one day. `outstanding = collectedPaise - depositedPaise`. */
export const PharmacyCashRowSchema = z.object({
  staffId: ObjectIdSchema,
  staffName: z.string(),
  /** COD orders this staff member delivered that day. */
  orders: z.number().int().nonnegative(),
  collectedPaise: PaiseSchema,
  depositedPaise: PaiseSchema,
  outstandingPaise: PaiseSchema,
  /** Order numbers still waiting for the deposit (for the admin's check). */
  outstandingOrders: z.array(z.string()),
  depositReference: z.string().nullable(),
  depositedAt: IsoDateTimeSchema.nullable(),
});
export type PharmacyCashRow = z.infer<typeof PharmacyCashRowSchema>;

export const PharmacyCashDaySchema = z.object({
  date: istDate,
  rows: z.array(PharmacyCashRowSchema),
  totals: z.object({
    orders: z.number().int().nonnegative(),
    collectedPaise: PaiseSchema,
    depositedPaise: PaiseSchema,
    outstandingPaise: PaiseSchema,
  }),
  /** Set once finance closes the day. A difference needs `closeNote`. */
  closed: z.boolean(),
  closeNote: z.string().nullable(),
});
export type PharmacyCashDay = z.infer<typeof PharmacyCashDaySchema>;

/**
 * `POST /platform/pharmacy-cash/deposits`: the staff member handed in the day's cash. `amountPaise`
 * must equal what is outstanding for that staff member and day (else `VALIDATION_FAILED`); their
 * collected orders become `deposited`. Audit-logged.
 */
/** `POST /platform/pharmacy-cash/close`. A day with cash still out needs a note of at least 5 characters. */
export const ClosePharmacyCashDayRequestSchema = z
  .object({
    date: istDate,
    note: z.string().trim().min(5).max(300).optional(),
  })
  .strict();
export type ClosePharmacyCashDayRequest = z.infer<typeof ClosePharmacyCashDayRequestSchema>;

export const RecordPharmacyCashDepositRequestSchema = z
  .object({
    staffId: ObjectIdSchema,
    date: istDate,
    amountPaise: PaiseSchema.refine((n) => n > 0, 'Enter the amount handed in'),
    reference: z.string().trim().regex(PHARMACY_CASH_REFERENCE_REGEX, 'Enter a reference'),
  })
  .strict();
export type RecordPharmacyCashDepositRequest = z.infer<
  typeof RecordPharmacyCashDepositRequestSchema
>;

/**
 * `POST /platform/pharmacy-orders/:id/cod-refund`: a manual refund of cash already collected (the
 * gateway cannot refund cash). Admin only, audit-logged, capped at what was collected.
 */
export const CodRefundPharmacyOrderRequestSchema = z
  .object({
    amountPaise: PaiseSchema.refine((n) => n > 0, 'Enter the amount'),
    reason: z.string().trim().min(3).max(200),
    reference: z.string().trim().regex(PHARMACY_CASH_REFERENCE_REGEX, 'Enter a reference'),
  })
  .strict();
export type CodRefundPharmacyOrderRequest = z.infer<typeof CodRefundPharmacyOrderRequestSchema>;
