/**
 * The flat monthly partner fee a lab pays Doqto (LB-33). Doqto sets an amount and a start month;
 * there is one row for each IST month from then on, `due` until finance records the payment
 * reference. Nothing here depends on bookings. A due month is overdue once that month has ended.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';
import { MarkPharmacySettlementPaidRequestSchema } from './pharmacy-settlements';

export const LAB_FEE_STATUSES = ['due', 'paid'] as const;
export const LabFeeStatusSchema = z.enum(LAB_FEE_STATUSES);
export type LabFeeStatus = z.infer<typeof LabFeeStatusSchema>;

/** An IST calendar month, `YYYY-MM`. */
export const LabFeeMonthKeySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month');

/** Rs 1,00,000 a month: a guard against a typing slip. The usual fee is Rs 5,000 to 10,000. */
export const LAB_FEE_MAX_PAISE = 10_000_000;

export const SetLabFeeRequestSchema = z
  .object({
    amountPaise: z.number().int().min(100).max(LAB_FEE_MAX_PAISE),
    startMonth: LabFeeMonthKeySchema,
  })
  .strict();
export type SetLabFeeRequest = z.infer<typeof SetLabFeeRequestSchema>;

/** The same rule as a pharmacy payout reference. */
export const MarkLabFeePaidRequestSchema = MarkPharmacySettlementPaidRequestSchema;
export type MarkLabFeePaidRequest = z.infer<typeof MarkLabFeePaidRequestSchema>;

export const LabFeeMonthSchema = z
  .object({
    month: LabFeeMonthKeySchema,
    amountPaise: z.number().int(),
    status: LabFeeStatusSchema,
    overdue: z.boolean(),
    reference: z.string().nullable(),
    paidAt: IsoDateTimeSchema.nullable(),
  })
  .strict();
export type LabFeeMonth = z.infer<typeof LabFeeMonthSchema>;

const summary = {
  fee: SetLabFeeRequestSchema.nullable(),
  overdueMonths: z.number().int(),
  overduePaise: z.number().int(),
};

/** `GET /console/workspaces/:id/lab/fee`: the lab's own fee, newest month first. Owner only. */
export const LabFeeStatementSchema = z
  .object({
    ...summary,
    currentMonth: LabFeeMonthKeySchema,
    months: z.array(LabFeeMonthSchema),
  })
  .strict();
export type LabFeeStatement = z.infer<typeof LabFeeStatementSchema>;

export const AdminLabFeeRowSchema = z
  .object({
    unitId: ObjectIdSchema,
    name: z.string(),
    city: z.string(),
    ...summary,
  })
  .strict();
export type AdminLabFeeRow = z.infer<typeof AdminLabFeeRowSchema>;

/** `GET /platform/lab-fees`: every lab, those with an overdue fee first. */
export const AdminLabFeeListSchema = z
  .object({ currentMonth: LabFeeMonthKeySchema, items: z.array(AdminLabFeeRowSchema) })
  .strict();
export type AdminLabFeeList = z.infer<typeof AdminLabFeeListSchema>;

/** `GET /platform/lab-fees/:unitId`, and the answer to setting a fee or marking a month paid. */
export const AdminLabFeeDetailSchema = LabFeeStatementSchema.extend({
  unitId: ObjectIdSchema,
  name: z.string(),
  city: z.string(),
}).strict();
export type AdminLabFeeDetail = z.infer<typeof AdminLabFeeDetailSchema>;
