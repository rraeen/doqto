import { z } from 'zod';
import { IsoDateTimeSchema } from './common';

/**
 * PH-100: the delivery fee is set by Doqto admin, by distance. One platform-wide list of slabs
 * (straight-line km from the shop to the delivery address) replaces each shop's own fee. Doqto
 * keeps the fee. Free-delivery-above and the minimum order stay per shop. Pickup has no fee.
 */
export const PHARMACY_DELIVERY_SLABS_MAX = 20;
/** The largest delivery distance an admin can set (km), and the largest fee (paise). */
export const PHARMACY_DELIVERY_MAX_KM = 100;
export const PHARMACY_DELIVERY_FEE_MAX_PAISE = 100_000_00;

export const PharmacyDeliveryFeeSlabSchema = z
  .object({
    /** The slab covers distances up to and including this many km (from the previous slab). */
    upToKm: z.number().positive().max(PHARMACY_DELIVERY_MAX_KM),
    feePaise: z.number().int().min(0).max(PHARMACY_DELIVERY_FEE_MAX_PAISE),
  })
  .strict();
export type PharmacyDeliveryFeeSlab = z.infer<typeof PharmacyDeliveryFeeSlabSchema>;

/** Slabs strictly ascending by `upToKm`, 1 to 20. The last slab is the maximum delivery distance. */
export const PharmacyDeliveryFeeSlabsSchema = z
  .array(PharmacyDeliveryFeeSlabSchema)
  .min(1)
  .max(PHARMACY_DELIVERY_SLABS_MAX)
  .superRefine((slabs, ctx) => {
    for (let i = 1; i < slabs.length; i++) {
      if (slabs[i]!.upToKm <= slabs[i - 1]!.upToKm) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'upToKm'],
          message: 'Each slab must reach farther than the one before',
        });
      }
    }
  });

/** `PUT /platform/pharmacy-delivery-fees` (admin only). Replaces the whole list. A reason is required. */
export const SetPharmacyDeliveryFeesRequestSchema = z
  .object({
    slabs: PharmacyDeliveryFeeSlabsSchema,
    reason: z.string().trim().min(5).max(300),
  })
  .strict();
export type SetPharmacyDeliveryFeesRequest = z.infer<typeof SetPharmacyDeliveryFeesRequestSchema>;

/** `GET/PUT /platform/pharmacy-delivery-fees`. Before an admin sets it, one default slab applies. */
export const PharmacyDeliveryFeesSchema = z.object({
  slabs: PharmacyDeliveryFeeSlabsSchema,
  /** `null` while the default is in use. */
  updatedAt: IsoDateTimeSchema.nullable(),
  updatedBy: z.string().nullable(),
});
export type PharmacyDeliveryFees = z.infer<typeof PharmacyDeliveryFeesSchema>;

/** The default until an admin saves: one slab, 5 km at Rs 30 (placeholder). */
export const DEFAULT_PHARMACY_DELIVERY_SLABS: readonly PharmacyDeliveryFeeSlab[] = [
  { upToKm: 5, feePaise: 3000 },
];

export interface PharmacyDeliveryFeeResolution {
  feePaise: number;
  /** Index of the slab used. */
  slabIndex: number;
  /** `false` when the distance was unknown and the first slab was used. */
  distanceKnown: boolean;
}

/**
 * The fee for a distance, or `null` when it is beyond the last slab (not deliverable:
 * `NOT_SERVICEABLE` / `outside_radius`). A slab includes its `upToKm`. An unknown distance
 * (`null`) uses the first slab and says so.
 */
export function resolvePharmacyDeliveryFee(
  slabs: readonly PharmacyDeliveryFeeSlab[],
  distanceKm: number | null,
): PharmacyDeliveryFeeResolution | null {
  const first = slabs[0];
  if (!first) return null;
  if (distanceKm === null || !Number.isFinite(distanceKm)) {
    return { feePaise: first.feePaise, slabIndex: 0, distanceKnown: false };
  }
  const d = Math.max(0, distanceKm);
  const i = slabs.findIndex((s) => d <= s.upToKm);
  if (i < 0) return null;
  return { feePaise: slabs[i]!.feePaise, slabIndex: i, distanceKnown: true };
}

/** What the cart says about the delivery distance (only when an address was sent). */
export const PharmacyCartDeliverySchema = z.object({
  /** Straight-line km, one decimal; `null` when the address has no known location. */
  distanceKm: z.number().nullable(),
  distanceKnown: z.boolean(),
  /** `false` when the address is beyond the maximum delivery distance. */
  deliverable: z.boolean(),
});
export type PharmacyCartDelivery = z.infer<typeof PharmacyCartDeliverySchema>;
