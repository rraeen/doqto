/**
 * Labs, commission, ledger and settlements (LB-37). Doqto collects online lab payments (LB-35) and
 * pays the lab its share once the booking's report is ready (the lab has done the work, as a
 * pharmacy is paid after delivery). Pay-at-lab bookings are never in the ledger: the lab already has
 * that money. The flat monthly partner fee (`lab-fees`) is a separate account and is never netted.
 *
 * The ledger has one entry for each online payment and one for each processed refund. Each entry
 * carries its commission (the lab's percent when the patient paid, default 0%), so
 * `labPaise = amountPaise - commissionPaise`. Amounts are integer paise. On statements
 * `commissionPaise` and `refundsPaise` are positive magnitudes and
 * `netPaise = grossPaise - commissionPaise - refundsPaise`. No statement names a patient or a test.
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
import {
  PHARMACY_SUSPEND_REASON_MAX,
  PHARMACY_SUSPEND_REASON_MIN,
  PharmacyCommissionPercentSchema,
} from './pharmacy-admin-controls';
import {
  MarkPharmacySettlementPaidRequestSchema,
  PHARMACY_SETTLEMENT_RUN_STATUSES,
  PHARMACY_SETTLEMENT_STATUSES,
} from './pharmacy-settlements';

/** The commission of a lab nobody set one for. */
export const DEFAULT_LAB_COMMISSION_PERCENT = 0;

export const LAB_LEDGER_TYPES = ['payment', 'refund'] as const;
export type LabLedgerType = (typeof LAB_LEDGER_TYPES)[number];

export const LAB_SETTLEMENT_STATUSES = PHARMACY_SETTLEMENT_STATUSES;
export const LabSettlementStatusSchema = z.enum(LAB_SETTLEMENT_STATUSES);
export type LabSettlementStatus = z.infer<typeof LabSettlementStatusSchema>;

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

/** One statement, as the lab and Doqto finance see it. */
export const LabSettlementSchema = z.object({
  id: ObjectIdSchema,
  /** `LS/<lab code>/<period end>`. */
  number: z.string(),
  periodFrom: istDate,
  periodTo: istDate,
  status: LabSettlementStatusSchema,
  /** Online payments of bookings whose report is ready. */
  grossPaise: PaiseSchema,
  /** Doqto's commission, less commission given back on refunds. */
  commissionPaise: z.number().int(),
  /** Refunds given back to patients (their commission share is in `commissionPaise`). */
  refundsPaise: z.number().int(),
  /** What Doqto pays the lab. Never negative on a statement that was made. */
  netPaise: z.number().int(),
  bookingCount: z.number().int().nonnegative(),
  generatedAt: IsoDateTimeSchema,
  paidAt: IsoDateTimeSchema.nullable(),
  reference: z.string().nullable(),
});
export type LabSettlement = z.infer<typeof LabSettlementSchema>;

export const AdminLabSettlementSchema = LabSettlementSchema.extend({
  unitId: ObjectIdSchema,
  labName: z.string(),
});
export type AdminLabSettlement = z.infer<typeof AdminLabSettlementSchema>;

/** One ledger entry on a statement: the booking code, what it is and the amounts. Nothing else. */
export const LabSettlementLineSchema = z.object({
  bookingCode: z.string(),
  type: z.enum(LAB_LEDGER_TYPES),
  /** Signed: a payment is positive, a refund negative. */
  amountPaise: z.number().int(),
  /** Signed like the amount: a refund gives its share of commission back. */
  commissionPaise: z.number().int(),
  /** The lab's part: `amountPaise - commissionPaise`. */
  labPaise: z.number().int(),
  at: IsoDateTimeSchema,
});
export type LabSettlementLine = z.infer<typeof LabSettlementLineSchema>;

export const LabSettlementDetailSchema = LabSettlementSchema.extend({
  lines: z.array(LabSettlementLineSchema),
});
export type LabSettlementDetail = z.infer<typeof LabSettlementDetailSchema>;

export const AdminLabSettlementDetailSchema = AdminLabSettlementSchema.extend({
  lines: z.array(LabSettlementLineSchema),
});
export type AdminLabSettlementDetail = z.infer<typeof AdminLabSettlementDetailSchema>;

const balances = {
  /** Payable now and not on a statement yet. Can be negative (a refund after the last statement). */
  payableNowPaise: z.number().int(),
  /** The lab's share of online payments whose report is not ready yet. */
  awaitingPaise: z.number().int(),
  commissionPercent: PharmacyCommissionPercentSchema,
};

/** `GET /console/workspaces/:id/lab/settlements` (owner only, newest first). */
export const LabSettlementListSchema = pageSchema(LabSettlementSchema).extend(balances);
export type LabSettlementList = z.infer<typeof LabSettlementListSchema>;

/** `GET /platform/lab-settlements?status=&unitId=&from=&to=&cursor=&limit=` (`from`, `to` bound `periodTo`). */
export const AdminLabSettlementsQuerySchema = CursorQuerySchema.extend({
  status: LabSettlementStatusSchema.optional(),
  unitId: ObjectIdSchema.optional(),
  from: istDate.optional(),
  to: istDate.optional(),
}).strict();
export type AdminLabSettlementsQuery = z.input<typeof AdminLabSettlementsQuerySchema>;

export const AdminLabSettlementListSchema = pageSchema(AdminLabSettlementSchema).extend({
  total: z.number().int().nonnegative(),
});
export type AdminLabSettlementList = z.infer<typeof AdminLabSettlementListSchema>;

/** `GET /platform/lab-settlements/labs`: every lab in the caller's zones with its balances. */
export const AdminLabPayoutRowSchema = z.object({
  unitId: ObjectIdSchema,
  name: z.string(),
  city: z.string(),
  ...balances,
});
export type AdminLabPayoutRow = z.infer<typeof AdminLabPayoutRowSchema>;
export const AdminLabPayoutListSchema = z.object({ items: z.array(AdminLabPayoutRowSchema) });
export type AdminLabPayoutList = z.infer<typeof AdminLabPayoutListSchema>;

export const GenerateLabSettlementRequestSchema = z
  .object({ unitId: ObjectIdSchema, periodTo: istDate })
  .strict();
export type GenerateLabSettlementRequest = z.infer<typeof GenerateLabSettlementRequestSchema>;

export const GenerateAllLabSettlementsRequestSchema = z.object({ periodTo: istDate }).strict();
export type GenerateAllLabSettlementsRequest = z.infer<
  typeof GenerateAllLabSettlementsRequestSchema
>;

/** What a run did for one lab; the statuses mean what they mean for pharmacy settlements. */
export const LabSettlementResultSchema = z.object({
  unitId: ObjectIdSchema,
  labName: z.string(),
  status: z.enum(PHARMACY_SETTLEMENT_RUN_STATUSES),
  settlement: AdminLabSettlementSchema.nullable(),
  netPaise: z.number().int(),
});
export type LabSettlementResult = z.infer<typeof LabSettlementResultSchema>;

export const GenerateAllLabSettlementsResultSchema = z.object({
  periodTo: istDate,
  created: z.number().int().nonnegative(),
  exists: z.number().int().nonnegative(),
  nothing: z.number().int().nonnegative(),
  carriedForward: z.number().int().nonnegative(),
  items: z.array(LabSettlementResultSchema),
});
export type GenerateAllLabSettlementsResult = z.infer<typeof GenerateAllLabSettlementsResultSchema>;

/** `POST /platform/lab-settlements/:id/pay`. The same reference again changes nothing. */
export const MarkLabSettlementPaidRequestSchema = MarkPharmacySettlementPaidRequestSchema;
export type MarkLabSettlementPaidRequest = z.infer<typeof MarkLabSettlementPaidRequestSchema>;

/** The payout file: pending statements unless another status is asked for. */
export const LAB_SETTLEMENT_EXPORT_COLUMNS = [
  'Statement',
  'Lab',
  'Period from',
  'Period to',
  'Bookings',
  'Gross',
  'Commission',
  'Refunds',
  'Net payable',
  'Status',
  'Reference',
] as const;

// ---- Commission ------------------------------------------------------------------------------

/** `PUT /platform/lab-commissions/:unitId`. Applies to payments made afterwards. Audited. */
export const SetLabCommissionRequestSchema = z
  .object({
    percent: PharmacyCommissionPercentSchema,
    reason: z.string().trim().min(PHARMACY_SUSPEND_REASON_MIN).max(PHARMACY_SUSPEND_REASON_MAX),
  })
  .strict();
export type SetLabCommissionRequest = z.infer<typeof SetLabCommissionRequestSchema>;

export const LabCommissionChangeSchema = z.object({
  percent: PharmacyCommissionPercentSchema,
  previousPercent: PharmacyCommissionPercentSchema,
  at: IsoDateTimeSchema,
  changedByName: z.string().nullable(),
  reason: z.string(),
});
export type LabCommissionChange = z.infer<typeof LabCommissionChangeSchema>;

/** `GET /platform/lab-commissions/:unitId`: the percent now and every change, newest first. */
export const LabCommissionSchema = z.object({
  unitId: ObjectIdSchema,
  percent: PharmacyCommissionPercentSchema,
  items: z.array(LabCommissionChangeSchema),
});
export type LabCommission = z.infer<typeof LabCommissionSchema>;
