/**
 * Pharmacy, admin controls (contract 6.35.0, PH-64): the Doqto team sets each shop's commission
 * and can suspend a shop. Owner decision D5: commission is a percentage per shop, 0 by default,
 * set only by Doqto and shown read-only to the shop. A change applies to orders delivered after it;
 * what the ledger already wrote is never rewritten. A suspended shop is hidden from patients and
 * takes no new orders, but its open orders finish.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';

export const PHARMACY_COMMISSION_NOTE_MAX = 200;
export const PHARMACY_SUSPEND_REASON_MIN = 5;
export const PHARMACY_SUSPEND_REASON_MAX = 300;

/** A percentage from 0 to 100 with at most two decimals. */
export const PharmacyCommissionPercentSchema = z
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.round(v * 100) / 100 === v, { message: 'Use at most 2 decimals' });

/** `PUT /platform/pharmacies/:unitId/commission`. A repeat of the current value changes nothing. */
export const SetPharmacyCommissionRequestSchema = z
  .object({
    percent: PharmacyCommissionPercentSchema,
    /** Why the rate changed. At least 5 characters. */
    reason: z.string().trim().min(PHARMACY_SUSPEND_REASON_MIN).max(PHARMACY_SUSPEND_REASON_MAX),
    note: z.string().trim().min(3).max(PHARMACY_COMMISSION_NOTE_MAX).optional(),
  })
  .strict();
export type SetPharmacyCommissionRequest = z.infer<typeof SetPharmacyCommissionRequestSchema>;

/** One change of a shop's commission. */
export const PharmacyCommissionChangeSchema = z.object({
  id: ObjectIdSchema,
  percent: PharmacyCommissionPercentSchema,
  previousPercent: PharmacyCommissionPercentSchema,
  at: IsoDateTimeSchema,
  /** Who changed it; `null` if that account is gone. */
  changedByName: z.string().nullable(),
  note: z.string().nullable(),
});
export type PharmacyCommissionChange = z.infer<typeof PharmacyCommissionChangeSchema>;

/** `GET /platform/pharmacies/:unitId/commission-history` (newest first) and the answer of `PUT`. */
export const PharmacyCommissionHistorySchema = z.object({
  /** The percentage now. */
  percent: PharmacyCommissionPercentSchema,
  items: z.array(PharmacyCommissionChangeSchema),
});
export type PharmacyCommissionHistory = z.infer<typeof PharmacyCommissionHistorySchema>;

/** `POST /platform/pharmacies/:unitId/suspend`: the reason is required and shown to the shop. */
export const SuspendPharmacyRequestSchema = z
  .object({
    reason: z.string().trim().min(PHARMACY_SUSPEND_REASON_MIN).max(PHARMACY_SUSPEND_REASON_MAX),
  })
  .strict();
export type SuspendPharmacyRequest = z.infer<typeof SuspendPharmacyRequestSchema>;
