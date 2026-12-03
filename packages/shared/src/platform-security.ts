import { z } from 'zod';
import { ObjectIdSchema } from './common';

/** Shown once, when a super admin or finance member starts authenticator setup. */
export const TotpSetupSchema = z
  .object({
    otpauthUrl: z.string().min(1),
    secret: z.string().min(16),
    recoveryCodes: z.array(z.string().min(8)).length(8),
  })
  .strict();
export type TotpSetup = z.infer<typeof TotpSetupSchema>;

export const TotpConfirmRequestSchema = z
  .object({ code: z.string().trim().min(6).max(32) })
  .strict();
export type TotpConfirmRequest = z.infer<typeof TotpConfirmRequestSchema>;

export const ViewLogQuerySchema = z
  .object({
    accountId: ObjectIdSchema.optional(),
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();
export type ViewLogQuery = z.infer<typeof ViewLogQuerySchema>;

export const ViewLogItemSchema = z
  .object({
    accountId: z.string(),
    accountName: z.string(),
    orderId: z.string(),
    /** Set when `orderId` is a lab booking id or a doctor booking (appointment) id. */
    subject: z.enum(['labBooking', 'appointment']).optional(),
    field: z.enum(['phone', 'address', 'name']),
    at: z.string().datetime(),
  })
  .strict();
export type ViewLogItem = z.infer<typeof ViewLogItemSchema>;

export const ViewLogListSchema = z
  .object({ items: z.array(ViewLogItemSchema) })
  .strict();
export type ViewLogList = z.infer<typeof ViewLogListSchema>;

/** Idle timeout and how long a rider still sees a patient's phone and street after delivery. */
export const SecuritySettingsSchema = z
  .object({
    idleMinutes: z.number().int().min(5).max(240),
    piiWindowHours: z.number().int().min(1).max(72),
  })
  .strict();
export type SecuritySettings = z.infer<typeof SecuritySettingsSchema>;
