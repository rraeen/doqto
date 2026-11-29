import { z } from 'zod';
import { PHARMACY_PINCODE_REGEX } from './pharmacy';

/** Zones group PIN codes into service areas. A PIN code belongs to at most one zone (ZN-01). */
export const ZONE_NAME_MIN = 2;
export const ZONE_NAME_MAX = 80;
export const ZONE_PINCODES_MAX = 200;

export const ZonePincodeSchema = z
  .string()
  .regex(PHARMACY_PINCODE_REGEX, 'Expected a 6-digit PIN code');

const ZoneFieldsSchema = z.object({
  name: z.string().trim().min(ZONE_NAME_MIN).max(ZONE_NAME_MAX),
  city: z.string().trim().min(2).max(80),
  pincodes: z
    .array(ZonePincodeSchema)
    .min(1)
    .max(ZONE_PINCODES_MAX)
    .refine((list) => new Set(list).size === list.length, 'PIN codes must not repeat'),
  active: z.boolean(),
});

export const CreateZoneRequestSchema = ZoneFieldsSchema.strict();
export type CreateZoneRequest = z.infer<typeof CreateZoneRequestSchema>;

export const UpdateZoneRequestSchema = ZoneFieldsSchema.strict();
export type UpdateZoneRequest = z.infer<typeof UpdateZoneRequestSchema>;

export const ZoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  pincodes: z.array(z.string()),
  active: z.boolean(),
  /** Pharmacy shops whose PIN code is in this zone. */
  shopCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const ZoneListSchema = z.object({ items: z.array(ZoneSchema) });
export type ZoneList = z.infer<typeof ZoneListSchema>;
