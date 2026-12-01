import {
  PutPharmacyShopRequestSchema,
  hasPermission,
  SetPharmacyOpenRequestSchema,
  type PharmacyShop as PharmacyShopDto,
  type PutPharmacyShopRequest,
  type Workspace,
} from '@doqto/shared';
import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { zoneIdForPincode } from '../console-auth/platform-scope';
import { Unit } from '../console-auth/organization.schema';
import { Zone } from '../zones/zone.schema';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyShop, type PharmacyShopDocument } from './pharmacy.schema';
import { PHARMACY_NEED, pharmacyScope, type PharmacyNeed } from './pharmacy-scope';

/** What the console reads: never `isListed` or `isDemo`, which belong to Doqto. */
export function toShopDto(shop: PharmacyShopDocument): PharmacyShopDto {
  return {
    id: shop._id.toHexString(),
    unitId: shop.unitId.toHexString(),
    slug: shop.slug,
    name: shop.name,
    logoUrl: shop.logoUrl ?? null,
    phone: shop.phone,
    about: shop.about ?? null,
    addressLine: shop.addressLine,
    area: shop.area ?? null,
    city: shop.city,
    state: shop.state,
    pincode: shop.pincode,
    // An empty pin sub-document (no coordinates) counts as no pin.
    location:
      shop.location?.coordinates?.length === 2
        ? {
            type: 'Point',
            coordinates: [shop.location.coordinates[0], shop.location.coordinates[1]],
          }
        : null,
    gstNumber: shop.gstNumber ?? null,
    licence: { number: shop.licence.number, documentUrl: shop.licence.documentUrl ?? null },
    hours: shop.hours.map((h) => ({ day: h.day, start: h.start, end: h.end })),
    delivery: {
      enabled: shop.delivery.enabled,
      area: shop.delivery.area,
      feePaise: shop.delivery.feePaise,
      freeAbovePaise: shop.delivery.freeAbovePaise ?? null,
      minOrderPaise: shop.delivery.minOrderPaise,
      etaMinutes: shop.delivery.etaMinutes,
      cutoffTime: shop.delivery.cutoffTime ?? null,
    },
    pickupEnabled: shop.pickupEnabled,
    codEnabled: shop.codEnabled,
    isOpen: shop.isOpen,
    commissionPercent: shop.commissionPercent,
    suspension: shop.suspendedAt
      ? { at: shop.suspendedAt.toISOString(), reason: shop.suspendedReason ?? '' }
      : null,
    updatedAt: (shop as unknown as { updatedAt: Date }).updatedAt.toISOString(),
  };
}

type ShopFields = PharmacyShopDto | PutPharmacyShopRequest;

/** Hours, delivery, pickup and cash on delivery, in a form that compares equal when unchanged. */
const settingsPart = (v: ShopFields): string =>
  JSON.stringify({
    hours: [...v.hours].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start)),
    delivery: v.delivery,
    pickupEnabled: v.pickupEnabled,
    codEnabled: v.codEnabled,
  });

/** The shop's own details. */
const profilePart = (v: ShopFields): string =>
  JSON.stringify({
    name: v.name,
    logoUrl: v.logoUrl,
    phone: v.phone,
    about: v.about,
    addressLine: v.addressLine,
    area: v.area,
    city: v.city,
    state: v.state,
    pincode: v.pincode,
    location: v.location,
    gstNumber: v.gstNumber,
  });

/**
 * The shop's profile, hours, delivery settings and open / closed switch (PH-13). The service is
 * named in the path; the member must belong to an approved pharmacy. Reading is for any member,
 * changing is by permission (PH-22): the profile needs `shopProfile`, the rest `shopSettings`, the
 * open / closed switch `orders` or `products`; the owner has them all.
 */
@Injectable()
export class PharmacyShopService {
  constructor(
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly workspaces: WorkspacesService,
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @Optional() @InjectModel(Zone.name) private readonly zones?: Model<Zone>,
  ) {}

  private scope(accountId: string, unitId: string, need: PharmacyNeed): Promise<Workspace> {
    return pharmacyScope(this.workspaces, accountId, unitId, need);
  }

  private notPublished(): AppException {
    return AppException.notFound('Your shop is not published yet');
  }

  async get(accountId: string, unitId: string): Promise<PharmacyShopDto> {
    await this.scope(accountId, unitId, PHARMACY_NEED.shopRead);
    const shop = await this.shops.findOne({ unitId: new Types.ObjectId(unitId) }).exec();
    if (!shop) throw this.notPublished();
    return toShopDto(shop);
  }

  async put(accountId: string, unitId: string, body: unknown): Promise<PharmacyShopDto> {
    const ws = await this.scope(accountId, unitId, PHARMACY_NEED.shopWrite);
    const parsed = zodCheck(PutPharmacyShopRequestSchema, body);
    // One request carries the whole shop, so each half is checked: the profile needs `shopProfile`,
    // hours, delivery, pickup and cash on delivery need `shopSettings`. A half that is unchanged is fine.
    const current = await this.shops.findOne({ unitId: new Types.ObjectId(unitId) }).exec();
    if (!current) throw this.notPublished();
    // PH-100: the delivery fee is set by Doqto by distance. An old client may still send `feePaise`;
    // it is accepted and ignored (the stored value is kept).
    const input = {
      ...parsed,
      delivery: { ...parsed.delivery, feePaise: current.delivery.feePaise },
    };
    const saved = toShopDto(current);
    if (!hasPermission(ws, 'shopSettings') && settingsPart(saved) !== settingsPart(input)) {
      throw AppException.forbidden('Not allowed for your account');
    }
    if (!hasPermission(ws, 'shopProfile') && profilePart(saved) !== profilePart(input)) {
      throw AppException.forbidden('Not allowed for your account');
    }
    const { location, ...rest } = input;
    const shop = await this.shops
      .findOneAndUpdate(
        { unitId: new Types.ObjectId(unitId) },
        location ? { $set: { ...rest, location } } : { $set: rest, $unset: { location: '' } },
        { new: true },
      )
      .exec();
    if (!shop) throw this.notPublished();
    // The service keeps one name everywhere (services list, admin requests, staff): follow the shop's.
    if (shop.name !== current.name) {
      await this.units.updateOne({ _id: shop.unitId }, { $set: { name: shop.name } }).exec();
    }
    if (this.zones && !current.zoneLocked && input.pincode !== current.pincode) {
      const zoneId = await this.zoneFor(input.pincode);
      await this.shops.updateOne({ _id: shop._id }, { $set: { zoneId } }).exec();
    }
    return toShopDto(shop);
  }

  private async zoneFor(pin: string): Promise<string | null> {
    if (!pin || !this.zones) return null;
    const rows = await this.zones.find({ pincodes: pin }).select('_id pincodes').lean().exec();
    return zoneIdForPincode(
      pin,
      rows.map((r) => ({ id: String(r._id), pincodes: r.pincodes ?? [] })),
    );
  }

  async setOpen(accountId: string, unitId: string, body: unknown): Promise<PharmacyShopDto> {
    await this.scope(accountId, unitId, PHARMACY_NEED.shopOpen);
    const { isOpen } = zodCheck(SetPharmacyOpenRequestSchema, body);
    const shop = await this.shops
      .findOneAndUpdate({ unitId: new Types.ObjectId(unitId) }, { $set: { isOpen } }, { new: true })
      .exec();
    if (!shop) throw this.notPublished();
    return toShopDto(shop);
  }
}
