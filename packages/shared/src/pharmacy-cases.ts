/**
 * Pharmacy, cases after the order is placed (contract 6.31.0, PH-51): the disputes Doqto support
 * works, opened by a patient's "Report a problem" on a delivered order. A dispute holds ids and a
 * fixed reason only: never the patient's free text, a medicine name or an address. Money is
 * integer paise.
 */
import { z } from 'zod';
import {
  CursorQuerySchema,
  IsoDateTimeSchema,
  ObjectIdSchema,
  PaiseSchema,
  pageSchema,
} from './common';
import {
  PHARMACY_DISPUTE_STATUSES,
  PHARMACY_PROBLEM_KINDS,
  PHARMACY_REASON_MAX,
  PHARMACY_REASON_MIN,
} from './pharmacy-orders';

/** One dispute, as Doqto support sees it. */
export const PharmacyDisputeSchema = z.object({
  id: ObjectIdSchema,
  orderId: ObjectIdSchema,
  orderNumber: z.string(),
  shopName: z.string(),
  kind: z.enum(PHARMACY_PROBLEM_KINDS),
  status: z.enum(PHARMACY_DISPUTE_STATUSES),
  openedAt: IsoDateTimeSchema,
  /** What support wrote when it closed the case; `null` while open. */
  resolutionNote: z.string().nullable(),
  /** What was refunded for it, in paise. */
  refundedPaise: PaiseSchema,
  resolvedAt: IsoDateTimeSchema.nullable(),
});
export type PharmacyDispute = z.infer<typeof PharmacyDisputeSchema>;

/** `GET /platform/pharmacy-disputes?status=&cursor=&limit=` (open ones oldest first). */
export const PharmacyDisputeListQuerySchema = CursorQuerySchema.extend({
  status: z.enum(PHARMACY_DISPUTE_STATUSES).optional(),
}).strict();
export type PharmacyDisputeListQuery = z.infer<typeof PharmacyDisputeListQuerySchema>;

export const PharmacyDisputePageSchema = pageSchema(PharmacyDisputeSchema).extend({
  total: z.number().int().nonnegative(),
});
export type PharmacyDisputePage = z.infer<typeof PharmacyDisputePageSchema>;

export const PHARMACY_DISPUTE_OUTCOMES = ['resolved', 'refunded', 'rejected'] as const;

/**
 * `POST /platform/pharmacy-disputes/:id/resolve`: close an open dispute. `refunded` needs
 * `refundPaise` (above 0, never above what is still unrefunded on the order); the other two must
 * not send one.
 */
export const ResolvePharmacyDisputeRequestSchema = z
  .object({
    outcome: z.enum(PHARMACY_DISPUTE_OUTCOMES),
    note: z.string().trim().min(PHARMACY_REASON_MIN).max(PHARMACY_REASON_MAX),
    refundPaise: PaiseSchema.min(1).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.outcome === 'refunded' && v.refundPaise === undefined) {
      ctx.addIssue({ code: 'custom', path: ['refundPaise'], message: 'Say how much to refund' });
    }
    if (v.outcome !== 'refunded' && v.refundPaise !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['refundPaise'],
        message: 'Only a refund has an amount',
      });
    }
  });
export type ResolvePharmacyDisputeRequest = z.infer<typeof ResolvePharmacyDisputeRequestSchema>;
