/**
 * Appointment (booking fee) payments for the Doqto team (AD-04). Money and references only: no
 * patient name or phone, and no clinical detail. A refund is "owed" when the booking was cancelled
 * and the gateway has not accepted the refund yet; only that can be retried.
 */
import { z } from 'zod';
import { PaymentProviderSchema } from './appointments';
import { IsoDateTimeSchema, ObjectIdSchema, PaiseSchema } from './common';
import { AppointmentStatusSchema, PaymentStatusSchema } from './enums';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `GET /platform/payments?status=&day=&cursor=&limit=` (`day`: the IST day the payment was started). */
export const AdminPaymentListQuerySchema = z
  .object({
    status: PaymentStatusSchema.optional(),
    day: Day.optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type AdminPaymentListQuery = z.infer<typeof AdminPaymentListQuerySchema>;

export const AdminPaymentRowSchema = z
  .object({
    id: ObjectIdSchema,
    status: PaymentStatusSchema,
    /** A refund is due and the gateway has not accepted it yet. */
    owed: z.boolean(),
    gateway: PaymentProviderSchema,
    amountPaise: PaiseSchema,
    /** What has gone back to the patient (processed refunds only). */
    refundedPaise: PaiseSchema,
    createdAt: IsoDateTimeSchema,
    /** The booked IST day. */
    appointmentDate: z.string().nullable(),
    doctorName: z.string(),
    clinicName: z.string(),
    isDemo: z.boolean(),
  })
  .strict();
export type AdminPaymentRow = z.infer<typeof AdminPaymentRowSchema>;

/** Sums over everything the filter matches, not only the page shown. */
export const AdminPaymentTotalsSchema = z
  .object({
    count: z.number().int().nonnegative(),
    /** Money taken from patients, including what was refunded afterwards. */
    collectedPaise: PaiseSchema,
    refundedPaise: PaiseSchema,
    /** Refunds the gateway accepted and is still processing. */
    refundAtGatewayPaise: PaiseSchema,
    owedPaise: PaiseSchema,
    owedCount: z.number().int().nonnegative(),
  })
  .strict();
export type AdminPaymentTotals = z.infer<typeof AdminPaymentTotalsSchema>;

/** Owed refunds first, then newest first. */
export const AdminPaymentPageSchema = z
  .object({
    items: z.array(AdminPaymentRowSchema),
    nextCursor: z.string().nullable(),
    totals: AdminPaymentTotalsSchema,
  })
  .strict();
export type AdminPaymentPage = z.infer<typeof AdminPaymentPageSchema>;

export const AdminPaymentDetailSchema = AdminPaymentRowSchema.extend({
  currency: z.string(),
  appointmentId: ObjectIdSchema,
  appointmentStatus: AppointmentStatusSchema.nullable(),
  gatewayOrderId: z.string(),
  gatewayPaymentId: z.string().nullable(),
  signatureVerified: z.boolean(),
  /** Why the money is owed back, while it is. */
  refundOwedReason: z.string().nullable(),
  refund: z
    .object({ id: z.string(), amountPaise: PaiseSchema, reason: z.string(), at: IsoDateTimeSchema })
    .strict()
    .nullable(),
  /** The refund is owed and nobody is sending it right now. */
  retryable: z.boolean(),
  /** A refund call to the gateway is running. */
  retryInProgress: z.boolean(),
}).strict();
export type AdminPaymentDetail = z.infer<typeof AdminPaymentDetailSchema>;

/** `POST /platform/payments/:id/retry-refund`. The amount is never sent: it is what was paid. */
export const AdminRefundRetryRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(200) })
  .strict();
export type AdminRefundRetryRequest = z.infer<typeof AdminRefundRetryRequestSchema>;

/**
 * - `refunded`: the gateway made the refund now.
 * - `pending`: the gateway accepted it now and is processing it.
 * - `already_requested`: a refund already exists; nothing was sent.
 * - `in_progress`: another press or the job is sending it; nothing was sent.
 * - `failed`: the gateway did not accept it; it stays owed.
 */
export const ADMIN_REFUND_RETRY_OUTCOMES = [
  'refunded',
  'pending',
  'already_requested',
  'in_progress',
  'failed',
] as const;
export const AdminRefundRetryResultSchema = z
  .object({ outcome: z.enum(ADMIN_REFUND_RETRY_OUTCOMES), payment: AdminPaymentDetailSchema })
  .strict();
export type AdminRefundRetryResult = z.infer<typeof AdminRefundRetryResultSchema>;
