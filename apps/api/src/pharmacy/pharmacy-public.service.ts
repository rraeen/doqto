import {
  PharmacySearchQuerySchema,
  parseNear,
  type LatLng,
  type Page,
  type PharmacyPublicCategory,
  type PharmacyShopCard,
  type PharmacyShopPage,
} from '@doqto/shared';
import { Injectable, Optional } from '@nestjs/common';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { hoursState } from './pharmacy-hours';
import { compareShops } from './pharmacy-ranking';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  type PharmacyShopDocument,
} from './pharmacy.schema';

/** Pilot scale: a city's shops are ranked in memory. A hard cap keeps a bad query cheap. */
const CANDIDATES_MAX = 2000;
const EARTH_RADIUS_KM = 6371;

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

const oneDecimal = (km: number): number => Math.round(km * 10) / 10;

/** The shop's map pin, or `null` (an empty pin sub-document counts as none). */
function pin(shop: PharmacyShopDocument): LatLng | null {
  const c = shop.location?.coordinates;
  return c?.length === 2 ? { lat: c[1], lng: c[0] } : null;
}

/**
 * Whether the shop delivers to the searched place, or `null` when that cannot be said (no
 * `pincode` and no `near`, or the shop's area needs the other one: a PIN-code area with only a
 * point to go on, a radius area with only a PIN code).
 */
export function deliversTo(
  shop: Pick<PharmacyShopDocument, 'delivery'>,
  distanceKm: number | null,
  pincode: string | undefined,
  hasNear: boolean,
): boolean | null {
  if (pincode === undefined && !hasNear) return null;
  if (!shop.delivery.enabled) return false;
  const area = shop.delivery.area;
  if (area.type === 'pincodes') {
    return pincode === undefined ? null : area.pincodes.includes(pincode);
  }
  // A radius around the shop's pin.
  if (!hasNear) return null;
  return distanceKm === null ? null : distanceKm <= area.radiusKm;
}

/** The public view of a shop. Never `isListed`, `isDemo` or `commissionPercent`. */
export function toShopCard(
  shop: PharmacyShopDocument,
  opts: {
    now: Date;
    distanceKm: number | null;
    pincode?: string;
    hasNear: boolean;
    /** PH-100: the platform's first-slab fee ("from"); the shop's own fee is no longer used. */
    fromFeePaise?: number;
  },
): PharmacyShopCard {
  const state = hoursState(shop.hours, opts.now);
  const open = shop.isOpen && state.withinHours;
  return {
    id: shop._id.toHexString(),
    slug: shop.slug,
    name: shop.name,
    logoUrl: shop.logoUrl ?? null,
    area: shop.area ?? null,
    city: shop.city,
    open,
    closesAt: open ? state.closesAt : null,
    opensAt: open || !state.nextOpenAt ? null : state.nextOpenAt.toISOString(),
    distanceKm: opts.distanceKm === null ? null : oneDecimal(opts.distanceKm),
    deliveryEnabled: shop.delivery.enabled,
    pickupEnabled: shop.pickupEnabled,
    deliveryFeePaise: opts.fromFeePaise ?? shop.delivery.feePaise,
    freeDeliveryAbovePaise: shop.delivery.freeAbovePaise ?? null,
    minOrderPaise: shop.delivery.minOrderPaise,
    etaMinutes: Math.max(1, shop.delivery.etaMinutes),
    deliversToYou: deliversTo(shop, opts.distanceKm, opts.pincode, opts.hasNear),
  };
}

/** Public pharmacies (PH-31): the list and a shop's page. Published shops only. */
@Injectable()
export class PharmacyPublicService {
  constructor(
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @Optional() private readonly fees?: PharmacyDeliveryFeeService,
  ) {}

  async list(raw: unknown, now: Date = new Date()): Promise<Page<PharmacyShopCard>> {
    // Strict: `sort=commission` or any other unknown key is a 400.
    const q = zodCheck(PharmacySearchQuerySchema, raw);
    const near = q.near ? parseNear(q.near) : null;
    const offset = decodeOffset(q.cursor);

    const fromFeePaise = await this.fees?.fromFeePaise();
    const filter: Record<string, unknown> = { isListed: true };
    if (q.city) filter.city = new RegExp(`^${escapeRegex(q.city)}$`, 'i');
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      const unitIds = await this.products.distinct('unitId', {
        active: true,
        stock: { $gt: 0 },
        $or: [{ name: rx }, { brand: rx }, { generic: rx }],
      });
      filter.$or = [{ name: rx }, { unitId: { $in: unitIds } }];
    }

    const found = await this.shops
      .find(filter)
      .select('-commissionPercent -isDemo')
      .limit(CANDIDATES_MAX)
      .exec();

    const cards = found
      .map((shop) => {
        const p = pin(shop);
        const distanceKm = near && p ? haversineKm(near, p) : null;
        return {
          card: toShopCard(shop, {
            now,
            distanceKm,
            pincode: q.pincode,
            hasNear: near !== null,
            fromFeePaise,
          }),
          raw: distanceKm,
        };
      })
      .filter(({ card, raw }) => {
        if (q.openNow && !card.open) return false;
        if (!near) return true;
        // Near a point: shops in range, plus any that deliver here from further away.
        if (raw !== null && raw <= q.radiusKm) return true;
        return card.deliversToYou === true;
      })
      .map(({ card }) => card);

    cards.sort(compareShops);

    const page = cards.slice(offset, offset + q.limit);
    return {
      items: page,
      nextCursor: offset + q.limit < cards.length ? encodeOffset(offset + q.limit) : null,
    };
  }

  async one(slug: string): Promise<PharmacyShopPage> {
    const shop = await this.shops
      .findOne({ slug, isListed: true })
      .select('-commissionPercent -isDemo')
      .exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');

    const counts = await this.products
      .aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { unitId: shop.unitId, active: true, categoryId: { $exists: true } } },
        { $group: { _id: '$categoryId', n: { $sum: 1 } } },
      ])
      .exec();
    const countOf = new Map(counts.map((c) => [c._id.toHexString(), c.n]));
    const cats = await this.categories
      .find({ unitId: shop.unitId, active: true })
      .sort({ order: 1 })
      .exec();
    const categories: PharmacyPublicCategory[] = cats
      .filter((c) => (countOf.get(c._id.toHexString()) ?? 0) > 0)
      .map((c) => ({
        id: c._id.toHexString(),
        name: c.name,
        slug: c.slug,
        productCount: countOf.get(c._id.toHexString()) ?? 0,
      }));

    const p = shop.location?.coordinates;
    return {
      ...toShopCard(shop, {
        now: new Date(),
        distanceKm: null,
        hasNear: false,
        fromFeePaise: await this.fees?.fromFeePaise(),
      }),
      about: shop.about ?? null,
      addressLine: shop.addressLine,
      pincode: shop.pincode,
      phone: shop.phone || null,
      location: p?.length === 2 ? [p[0], p[1]] : null,
      hours: shop.hours.map((h) => ({ day: h.day, start: h.start, end: h.end })),
      // Cash on delivery (PH-101): the real shop setting; checkout also needs delivery and the limit.
      codEnabled: shop.codEnabled,
      drugLicenceNumber: shop.licence.number,
      categories,
    };
  }
}
