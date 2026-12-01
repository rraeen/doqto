/**
 * Assigning pharmacy deliveries to a person (DP-01 to DP-04, DL-04 to DL-08).
 * Order numbers are the handle: the zone queue does not carry an order id.
 */
import { z } from 'zod';
import { IST_DATE_REGEX, IsoDateTimeSchema, ObjectIdSchema, PaiseSchema } from './common';

export const DELIVERY_FAIL_REASONS = [
  'nobody_home',
  'wrong_address',
  'patient_refused',
  'other',
] as const;
export type DeliveryFailReason = (typeof DELIVERY_FAIL_REASONS)[number];

export const ASSIGNMENT_ACTIONS = ['assigned', 'reassigned', 'released', 'claimed'] as const;

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

export const PharmacyRiderSchema = z
  .object({
    accountId: ObjectIdSchema,
    name: z.string(),
    openOrders: z.number().int().nonnegative(),
  })
  .strict();
export type PharmacyRider = z.infer<typeof PharmacyRiderSchema>;

export const PharmacyRiderListSchema = z
  .object({
    runSize: z.number().int().positive(),
    items: z.array(PharmacyRiderSchema),
  })
  .strict();
export type PharmacyRiderList = z.infer<typeof PharmacyRiderListSchema>;

export const PharmacyAssignmentSchema = z
  .object({
    action: z.enum(ASSIGNMENT_ACTIONS),
    accountId: ObjectIdSchema.nullable(),
    name: z.string(),
    at: IsoDateTimeSchema,
    byAccountId: ObjectIdSchema,
    reason: z.string().nullable(),
  })
  .strict();
export type PharmacyAssignment = z.infer<typeof PharmacyAssignmentSchema>;

export const AssignPharmacyOrdersRequestSchema = z
  .object({
    orderNumbers: z.array(z.string().trim().min(1)).min(1).max(20),
    accountId: ObjectIdSchema,
    reason: z.string().trim().min(5).max(300).optional(),
  })
  .strict();
export type AssignPharmacyOrdersRequest = z.infer<typeof AssignPharmacyOrdersRequestSchema>;

export const ReleasePharmacyOrderRequestSchema = z
  .object({
    orderNumber: z.string().trim().min(1),
    reason: z.string().trim().min(5).max(300),
  })
  .strict();
export type ReleasePharmacyOrderRequest = z.infer<typeof ReleasePharmacyOrderRequestSchema>;

export const ClaimPharmacyOrderRequestSchema = z
  .object({ orderNumber: z.string().trim().min(1) })
  .strict();
export type ClaimPharmacyOrderRequest = z.infer<typeof ClaimPharmacyOrderRequestSchema>;

export const FailPharmacyDeliveryRequestSchema = z
  .object({
    reason: z.enum(DELIVERY_FAIL_REASONS),
    note: z.string().trim().min(3).max(300).optional(),
  })
  .strict();
export type FailPharmacyDeliveryRequest = z.infer<typeof FailPharmacyDeliveryRequestSchema>;

export const DispatchSettingsSchema = z
  .object({
    runSize: z.number().int().min(1).max(20),
    claimEnabled: z.boolean(),
  })
  .strict();
export type DispatchSettings = z.infer<typeof DispatchSettingsSchema>;

export const PharmacyAssignmentResultSchema = z
  .object({
    orderNumber: z.string(),
    assigneeName: z.string().nullable(),
    assignments: z.array(PharmacyAssignmentSchema),
  })
  .strict();
export type PharmacyAssignmentResult = z.infer<typeof PharmacyAssignmentResultSchema>;

export const PharmacyAssignmentBatchSchema = z
  .object({ items: z.array(PharmacyAssignmentResultSchema) })
  .strict();
export type PharmacyAssignmentBatch = z.infer<typeof PharmacyAssignmentBatchSchema>;

export const PharmacyMyDeliverySchema = z
  .object({
    id: ObjectIdSchema,
    number: z.string(),
    shopName: z.string(),
    shopPhone: z.string(),
    area: z.string(),
    pincode: z.string(),
    status: z.enum(['dispatched', 'out_for_delivery', 'delivered']),
    cashToCollectPaise: z.number().int().nonnegative().nullable(),
    /** Absent after the patient-detail window, and as soon as the order is given to someone else. */
    patientPhone: z.string().nullable(),
    addressLine: z.string().nullable(),
    otpLocked: z.boolean(),
  })
  .strict();
export type PharmacyMyDelivery = z.infer<typeof PharmacyMyDeliverySchema>;

export const PharmacyMyDeliveriesSchema = z
  .object({
    claimEnabled: z.boolean(),
    items: z.array(PharmacyMyDeliverySchema),
  })
  .strict();
export type PharmacyMyDeliveries = z.infer<typeof PharmacyMyDeliveriesSchema>;

export const PharmacyMyDaySchema = z
  .object({
    date: istDate,
    delivered: z.number().int().nonnegative(),
    cashCollectedPaise: PaiseSchema,
    cashWithMePaise: PaiseSchema,
  })
  .strict();
export type PharmacyMyDay = z.infer<typeof PharmacyMyDaySchema>;

export const PharmacyRidersQuerySchema = z
  .object({ orderNumber: z.string().trim().min(1) })
  .strict();
