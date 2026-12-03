/**
 * Platform settings (AD-06). A read-only status of the provider mode and feature switches (on or
 * off only, never a key, secret or connection string), and the few business values the Doqto team
 * may change while the system runs. `null` means "not set": the current configuration applies.
 */
import { z } from 'zod';
import { IsoDateTimeSchema } from './common';
import { ProviderModeSchema } from './enums';
import { LAB_PAYMENT_WINDOW_MINUTES } from './labs';
import { PHARMACY_PAYMENT_WINDOW_MINUTES } from './pharmacy-orders';

export const PAYMENT_WINDOW_MIN_MINUTES = 5;
export const PAYMENT_WINDOW_MAX_MINUTES = 60;
export const SETTINGS_REASON_MIN = 5;
export const SETTINGS_REASON_MAX = 300;
export const SETTINGS_HISTORY_LIMIT = 20;
export const SUPPORT_PHONE_REGEX = /^\+?\d[\d -]{6,18}\d$/;

export const PAYMENT_WINDOW_DEFAULTS = {
  pharmacyPaymentWindowMinutes: PHARMACY_PAYMENT_WINDOW_MINUTES,
  labPaymentWindowMinutes: LAB_PAYMENT_WINDOW_MINUTES,
} as const;

export const FEATURE_SWITCHES = [
  'backgroundJobs',
  'pharmacyOrdering',
  'labReports',
  'labOnlinePayments',
  'labInvoices',
] as const;
export type FeatureSwitch = (typeof FEATURE_SWITCHES)[number];

const supportPhone = z.string().trim().regex(SUPPORT_PHONE_REGEX, 'Enter a phone number');
const supportEmail = z.string().trim().max(120).pipe(z.email('Enter an email address'));
const windowMinutes = z
  .number()
  .int()
  .min(PAYMENT_WINDOW_MIN_MINUTES)
  .max(PAYMENT_WINDOW_MAX_MINUTES);

export const PlatformSettingValuesSchema = z
  .object({
    supportPhone: supportPhone.nullable(),
    supportEmail: supportEmail.nullable(),
    pharmacyPaymentWindowMinutes: windowMinutes.nullable(),
    labPaymentWindowMinutes: windowMinutes.nullable(),
  })
  .strict();
export type PlatformSettingValues = z.infer<typeof PlatformSettingValuesSchema>;

/** `PUT /platform/settings`: all four values (`null` clears one) and why. */
export const UpdatePlatformSettingsRequestSchema = PlatformSettingValuesSchema.extend({
  reason: z.string().trim().min(SETTINGS_REASON_MIN).max(SETTINGS_REASON_MAX),
}).strict();
export type UpdatePlatformSettingsRequest = z.infer<typeof UpdatePlatformSettingsRequestSchema>;

export const PlatformSettingChangeSchema = z
  .object({
    at: IsoDateTimeSchema,
    by: z.string(),
    reason: z.string(),
    before: PlatformSettingValuesSchema,
    after: PlatformSettingValuesSchema,
  })
  .strict();
export type PlatformSettingChange = z.infer<typeof PlatformSettingChangeSchema>;

export const PlatformSettingsSchema = z
  .object({
    status: z
      .object({
        providerMode: ProviderModeSchema,
        features: z.array(
          z.object({ key: z.enum(FEATURE_SWITCHES), on: z.boolean() }).strict(),
        ),
      })
      .strict(),
    /** What has been saved; `null` where the current configuration applies. */
    values: PlatformSettingValuesSchema,
    /** The windows used when nothing is saved. */
    defaults: z
      .object({
        pharmacyPaymentWindowMinutes: z.number().int(),
        labPaymentWindowMinutes: z.number().int(),
      })
      .strict(),
    /** Newest first. */
    history: z.array(PlatformSettingChangeSchema),
  })
  .strict();
export type PlatformSettings = z.infer<typeof PlatformSettingsSchema>;

/** `GET /support-contact` (public): how a patient reaches Doqto, when the team has set it. */
export const SupportContactSchema = z
  .object({ phone: z.string().nullable(), email: z.string().nullable() })
  .strict();
export type SupportContact = z.infer<typeof SupportContactSchema>;
