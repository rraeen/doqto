import { PHARMACY_DEFAULT_CATEGORIES, checkUnitProfile } from '@doqto/shared';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Account } from '../console-auth/account.schema';
import { zoneIdForPincode } from '../console-auth/platform-scope';
import type { UnitDocument } from '../console-auth/organization.schema';
import { Zone } from '../zones/zone.schema';
import { AppConfig } from '../config/app-config.service';
import { plainSlug, retryOnSlugConflict, uniqueSlug } from '../doctors/slug';
import { GEOCODER_PROVIDER, type GeocoderProvider } from '../integrations';
import { PharmacyCategory, PharmacyShop } from './pharmacy.schema';

/** How long approval waits for a map pin before leaving it for the owner to set. */
const GEOCODE_TIMEOUT_MS = 4000;

export const categorySlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Puts an approved pharmacy unit on the patient site (PH-12): one `pharmacyShops` record and the
 * default categories. Called by `UnitPublishingService` when Doqto decides on the application.
 * Approving again changes nothing the owner may have edited since; any other decision lists the
 * shop off (`isListed: false`) and keeps all its data.
 */
@Injectable()
export class PharmacyPublishingService {
  private readonly logger = new Logger(PharmacyPublishingService.name);

  constructor(
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly config: AppConfig,
    @Inject(GEOCODER_PROVIDER) private readonly geocoder: GeocoderProvider,
    @Optional() @InjectModel(Zone.name) private readonly zones?: Model<Zone>,
  ) {}

  async publish(unit: UnitDocument, ownerAccountId: UnitDocument['_id']): Promise<void> {
    const res = checkUnitProfile('pharmacy', unit.profile ?? {});
    if (!res.ok) throw new Error('Approved pharmacy application is incomplete');
    const p = res.profile as Record<string, string | boolean | undefined>;
    const name = String(p.storeName);
    const cityLabel = String(p.city).trim();
    const address = String(p.address).trim();
    const gstNumber = typeof p.gstNumber === 'string' && p.gstNumber ? p.gstNumber : null;
    const licence = String(p.drugLicenceNumber);

    // Categories first: they are idempotent, so a retry after a crash still ends complete.
    const existing = await this.shops.findOne({ unitId: unit._id }).exec();
    if (!existing) await this.seedCategories(unit);

    if (existing) {
      // What the owner edited since (name, hours, delivery) is kept; the licence is the
      // application's, and the pin is filled only if it is still missing.
      existing.set({ 'licence.number': licence });
      // A suspended shop stays off the site until Doqto reinstates it (PH-64).
      if (!existing.suspendedAt) existing.set({ isListed: true });
      if (!existing.location) await this.setLocation(existing, address, cityLabel);
      await existing.save();
    } else {
      const account = await this.accounts.findById(ownerAccountId, { phone: 1 }).lean().exec();
      const pincode = /\b[1-9]\d{5}\b/.exec(address)?.[0] ?? '';
      const shop = {
        unitId: unit._id,
        name,
        phone: account?.phone ?? '',
        addressLine: address,
        city: cityLabel,
        pincode,
        gstNumber,
        licence: { number: licence, documentUrl: null },
        delivery: {
          enabled: false,
          area: { type: 'pincodes' as const, pincodes: pincode ? [pincode] : [] },
        },
        pickupEnabled: true,
        // The owner turns delivery on (with its area and fee) in the shop settings.
        codEnabled: true,
        isOpen: false,
        isListed: true,
        isDemo: this.config.isDemo,
        zoneId: await this.zoneFor(pincode),
      };
      const created = await retryOnSlugConflict(async () => {
        const slug = await uniqueSlug(plainSlug(name, cityLabel, 'pharmacy'), async (s) =>
          Boolean(await this.shops.exists({ slug: s }).exec()),
        );
        return new this.shops({ ...shop, slug }).save();
      });
      await this.setLocation(created, address, cityLabel);
      await created.save();
    }
    this.logger.log(`Published pharmacy application ${unit._id.toHexString()} as a shop`);
  }

  private async zoneFor(pin: string): Promise<string | null> {
    if (!pin || !this.zones) return null;
    const rows = await this.zones.find({ pincodes: pin }).select('_id pincodes').lean().exec();
    return zoneIdForPincode(
      pin,
      rows.map((r) => ({ id: String(r._id), pincodes: r.pincodes ?? [] })),
    );
  }

  async unpublish(unit: UnitDocument): Promise<void> {
    const r = await this.shops
      .updateOne({ unitId: unit._id }, { $set: { isListed: false } })
      .exec();
    if (r.modifiedCount > 0) {
      this.logger.log(`Took pharmacy ${unit._id.toHexString()} off the patient site`);
    }
  }

  private async seedCategories(unit: UnitDocument): Promise<void> {
    for (const [order, name] of PHARMACY_DEFAULT_CATEGORIES.entries()) {
      const slug = categorySlug(name);
      await this.categories
        .updateOne(
          { unitId: unit._id, slug },
          { $setOnInsert: { unitId: unit._id, slug, name, order, active: true } },
          { upsert: true },
        )
        .exec();
    }
  }

  /** Best effort: no pin is a normal outcome, the owner sets it on the map. */
  private async setLocation(
    shop: { set(path: string, v: unknown): unknown },
    address: string,
    city: string,
  ): Promise<void> {
    try {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('geocode timeout')), GEOCODE_TIMEOUT_MS);
      });
      const found = await Promise.race([this.geocoder.geocode({ address, city }), timeout]).finally(
        () => clearTimeout(timer),
      );
      const first = found[0];
      if (first) {
        shop.set('location', { type: 'Point', coordinates: [first.lng, first.lat] });
      }
    } catch (e) {
      this.logger.warn(
        `No map pin for a new pharmacy: ${e instanceof Error ? e.message : 'failed'}`,
      );
    }
  }
}
