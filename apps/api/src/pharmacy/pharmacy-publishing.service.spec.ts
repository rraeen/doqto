import { PHARMACY_DEFAULT_CATEGORIES } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import type { AppConfig } from '../config/app-config.service';
import { Account, AccountSchema } from '../console-auth/account.schema';
import type { UnitDocument } from '../console-auth/organization.schema';
import type { GeocoderProvider } from '../integrations';
import { PharmacyPublishingService } from './pharmacy-publishing.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

const profile = {
  storeName: 'Sharma Medical Store',
  ownerName: 'R Sharma',
  city: 'Bareilly',
  address: '12 Civil Lines, Bareilly 243001',
  drugLicenceNumber: 'UP-DL-1234',
  drugLicenceValidUntil: '2030-12-31',
  pharmacistName: 'A Sharma',
  pharmacistRegistrationNumber: 'PH-555',
  homeDelivery: true,
};

describe('PharmacyPublishingService (PH-12)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let shops: Model<PharmacyShop>;
  let categories: Model<PharmacyCategory>;
  let accounts: Model<Account>;
  let geocode: jest.Mock;
  let service: PharmacyPublishingService;
  const owner = new Types.ObjectId();

  const unit = (over: Partial<{ _id: Types.ObjectId; profile: object; status: string }> = {}) =>
    ({
      _id: new Types.ObjectId(),
      kind: 'pharmacy',
      status: 'verified',
      profile,
      ...over,
    }) as unknown as UnitDocument;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph12' }).asPromise();
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    accounts = conn.model(Account.name, AccountSchema);
    await Promise.all([shops.init(), categories.init(), accounts.init()]);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([shops.deleteMany({}), categories.deleteMany({}), accounts.deleteMany({})]);
    geocode = jest
      .fn()
      .mockResolvedValue([{ lat: 28.36, lng: 79.43, label: 'x', precision: 'exact' }]);
    service = new PharmacyPublishingService(
      shops,
      categories,
      accounts,
      { isDemo: true } as AppConfig,
      { geocode } as unknown as GeocoderProvider,
    );
  });

  it('approval creates the shop (unique slug, pin, licence, closed) and 8 default categories', async () => {
    const u = unit();
    await service.publish(u, owner);

    const shop = await shops.findOne({ unitId: u._id }).lean();
    expect(shop).toMatchObject({
      name: 'Sharma Medical Store',
      slug: 'sharma-medical-store-bareilly',
      city: 'Bareilly',
      pincode: '243001',
      isListed: true,
      isOpen: false,
      isDemo: true,
      pickupEnabled: true,
      licence: { number: 'UP-DL-1234', documentUrl: null },
      delivery: { enabled: false },
    });
    expect(shop?.location?.coordinates).toEqual([79.43, 28.36]);

    const cats = await categories.find({ unitId: u._id }).sort({ order: 1 }).lean();
    expect(cats.map((c) => c.name)).toEqual([...PHARMACY_DEFAULT_CATEGORIES]);
    expect(cats.map((c) => c.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('copies the owner phone when the account has one', async () => {
    const a = await accounts.create({ name: 'Owner', phone: '+919876543210', passwordHash: 'x' });
    const u = unit();
    await service.publish(u, a._id);
    expect((await shops.findOne({ unitId: u._id }).lean())?.phone).toBe('+919876543210');
  });

  it('gives two shops with the same name and city different slugs', async () => {
    await service.publish(unit(), owner);
    await service.publish(unit(), owner);
    const slugs = (await shops.find().lean()).map((s) => s.slug).sort();
    expect(slugs).toEqual(['sharma-medical-store-bareilly', 'sharma-medical-store-bareilly-2']);
  });

  it('approving again is idempotent and keeps what the owner changed', async () => {
    const u = unit();
    await service.publish(u, owner);
    await shops.updateOne({ unitId: u._id }, { $set: { name: 'Renamed', isOpen: true } });
    await categories.deleteOne({ unitId: u._id, slug: 'devices' });
    await categories.updateOne({ unitId: u._id, slug: 'vitamins' }, { $set: { name: 'Vits' } });

    await service.publish(
      unit({ _id: u._id, profile: { ...profile, drugLicenceNumber: 'UP-DL-9' } }),
      owner,
    );

    expect(await shops.countDocuments({ unitId: u._id })).toBe(1);
    expect(await categories.countDocuments({ unitId: u._id })).toBe(7);
    const shop = await shops.findOne({ unitId: u._id }).lean();
    expect(shop).toMatchObject({ name: 'Renamed', isOpen: true, isListed: true });
    expect(shop?.licence.number).toBe('UP-DL-9');
    expect(shop?.slug).toBe('sharma-medical-store-bareilly');
    expect((await categories.findOne({ unitId: u._id, slug: 'vitamins' }).lean())?.name).toBe(
      'Vits',
    );
  });

  it('suspending lists the shop off and approving again lists it back, with the same data', async () => {
    const u = unit();
    await service.publish(u, owner);
    await service.unpublish(unit({ _id: u._id, status: 'suspended' }));
    expect((await shops.findOne({ unitId: u._id }).lean())?.isListed).toBe(false);
    expect(await categories.countDocuments({ unitId: u._id })).toBe(8);

    await service.publish(u, owner);
    expect((await shops.findOne({ unitId: u._id }).lean())?.isListed).toBe(true);
    expect(await shops.countDocuments({ unitId: u._id })).toBe(1);
  });

  it('un-publishing a unit that was never published does nothing', async () => {
    await expect(service.unpublish(unit())).resolves.toBeUndefined();
    expect(await shops.countDocuments()).toBe(0);
  });

  it('still publishes when there is no map pin (geocoder fails or finds nothing)', async () => {
    geocode.mockRejectedValueOnce(new Error('down'));
    const a = unit();
    await service.publish(a, owner);
    expect((await shops.findOne({ unitId: a._id }).lean())?.location).toBeUndefined();

    geocode.mockResolvedValueOnce([]);
    const b = unit();
    await service.publish(b, owner);
    expect((await shops.findOne({ unitId: b._id }).lean())?.location).toBeUndefined();

    // A later approval fills the pin when it is missing.
    await service.publish(a, owner);
    expect((await shops.findOne({ unitId: a._id }).lean())?.location?.coordinates).toEqual([
      79.43, 28.36,
    ]);
  });

  it('refuses an incomplete application', async () => {
    await expect(service.publish(unit({ profile: { storeName: 'X' } }), owner)).rejects.toThrow(
      'incomplete',
    );
  });
});
