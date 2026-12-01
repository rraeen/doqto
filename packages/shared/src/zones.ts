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
  /** Team accounts whose scope includes this zone. */
  peopleCount: z.number().int().nonnegative(),
  /** Pharmacy orders in this zone that are not finished. */
  openOrderCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const ZoneListSchema = z.object({ items: z.array(ZoneSchema) });
export type ZoneList = z.infer<typeof ZoneListSchema>;

/** A pharmacy shop whose PIN code is not in any zone (ZN-02). Super admin only. */
export const UnassignedShopSchema = z
  .object({
    unitId: z.string(),
    name: z.string(),
    pincode: z.string(),
  })
  .strict();
export type UnassignedShop = z.infer<typeof UnassignedShopSchema>;

export const UnassignedShopListSchema = z.object({ items: z.array(UnassignedShopSchema) }).strict();
export type UnassignedShopList = z.infer<typeof UnassignedShopListSchema>;

/** A super admin picks the zone, or clears it so the PIN code decides again. */
export const AssignShopZoneRequestSchema = z
  .object({ zoneId: z.string().nullable() })
  .strict();
export type AssignShopZoneRequest = z.infer<typeof AssignShopZoneRequestSchema>;
