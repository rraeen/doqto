import {
  DEFAULT_PHARMACY_DELIVERY_SLABS,
  SetPharmacyDeliveryFeesRequestSchema,
  resolvePharmacyDeliveryFee,
  type PharmacyDeliveryFeeResolution,
  type PharmacyDeliveryFeeSlab,
  type PharmacyDeliveryFees,
} from '@doqto/shared';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { zodCheck } from '../common/http/zod-check';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { GEOCODER_PROVIDER, type GeocoderProvider } from '../integrations';
import { PharmacyPlatformConfig } from './pharmacy-platform-config.schema';

const KEY = 'delivery_fees';
/** The audit entity id of the delivery fee settings (there is one document). */
const AUDIT_ENTITY_ID = '0000000000000000000d0100';
/** How long saving an address waits for the geocoder before giving up. */
export const GEOCODE_TIMEOUT_MS = 2500;

/** Local copy of the great-circle distance: importing it from the public service would be a cycle. */
function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

type Point = { coordinates: readonly number[] } | null | undefined;

export interface DeliveryQuote {
  /** `null` when the address is beyond the last slab (not deliverable). */
  fee: PharmacyDeliveryFeeResolution | null;
  /** Straight-line km (one decimal), `null` when a location is missing. */
  distanceKm: number | null;
}

/**
 * The platform delivery fee by distance (PH-100). Distance is the straight line (haversine) from
 * the shop `location` to the address `location`. If either location is unknown the first slab is
 * used with `distanceKnown: false` (an address saved without a pin is geocoded once, server-side,
 * with a short timeout, see `geocode`). Beyond the last slab the address is not deliverable.
 */
@Injectable()
export class PharmacyDeliveryFeeService {
  constructor(
    @InjectModel(PharmacyPlatformConfig.name)
    private readonly config: Model<PharmacyPlatformConfig>,
    private readonly audit: AuditService,
    @Optional() @Inject(GEOCODER_PROVIDER) private readonly geocoder?: GeocoderProvider,
  ) {}

  async get(): Promise<PharmacyDeliveryFees> {
    const doc = await this.config.findOne({ key: KEY }).exec();
    if (!doc || doc.slabs.length === 0) {
      return {
        slabs: DEFAULT_PHARMACY_DELIVERY_SLABS.map((s) => ({ ...s })),
        updatedAt: null,
        updatedBy: null,
      };
    }
    return {
      slabs: doc.slabs.map((s) => ({ upToKm: s.upToKm, feePaise: s.feePaise })),
      updatedAt: (doc as unknown as { updatedAt: Date }).updatedAt.toISOString(),
      updatedBy: doc.updatedBy ?? null,
    };
  }

  async set(admin: PlatformUser, body: unknown): Promise<PharmacyDeliveryFees> {
    const { slabs, reason } = zodCheck(SetPharmacyDeliveryFeesRequestSchema, body);
    const before = await this.get();
    await this.config
      .updateOne(
        { key: KEY },
        { $set: { slabs, updatedBy: admin.name || admin.id }, $setOnInsert: { key: KEY } },
        { upsert: true },
      )
      .exec();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.delivery_fees_set',
      entity: 'pharmacyPlatformConfig',
      entityId: new Types.ObjectId(AUDIT_ENTITY_ID),
      before: { slabs: before.slabs },
      after: { slabs, reason },
    });
    return this.get();
  }

  async slabs(): Promise<PharmacyDeliveryFeeSlab[]> {
    return (await this.get()).slabs;
  }

  /** The "from" fee shown on shop cards and pages: the first slab. */
  async fromFeePaise(): Promise<number> {
    return (await this.slabs())[0]?.feePaise ?? 0;
  }

  /** The fee for a delivery to `address` from `shop`. */
  async quote(
    shop: { location?: Point },
    address: { location?: Point } | null,
  ): Promise<DeliveryQuote> {
    const slabs = await this.slabs();
    const s = shop.location?.coordinates;
    const a = address?.location?.coordinates;
    const km =
      s && a && s.length === 2 && a.length === 2
        ? Math.round(haversineKm({ lat: a[1]!, lng: a[0]! }, { lat: s[1]!, lng: s[0]! }) * 10) / 10
        : null;
    return { fee: resolvePharmacyDeliveryFee(slabs, km), distanceKm: km };
  }

  /**
   * Best-effort pin for an address saved without one. Never throws, never logs the address; returns
   * `null` when there is no geocoder, no match or it takes longer than `GEOCODE_TIMEOUT_MS`.
   */
  async geocode(a: {
    line1: string;
    city: string;
    state: string;
    pincode: string;
  }): Promise<{ type: 'Point'; coordinates: [number, number] } | null> {
    if (!this.geocoder) return null;
    try {
      const found = await Promise.race([
        this.geocoder.geocode({
          address: a.line1,
          city: a.city,
          state: a.state,
          pincode: a.pincode,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), GEOCODE_TIMEOUT_MS).unref()),
      ]);
      const hit = found?.[0];
      return hit ? { type: 'Point', coordinates: [hit.lng, hit.lat] } : null;
    } catch {
      return null;
    }
  }
}
