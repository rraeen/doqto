import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyPublicService, deliversTo, haversineKm } from './pharmacy-public.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

// Monday 2026-11-30 12:00 IST.
const NOW = new Date('2026-11-30T12:00:00+05:30');
// Lucknow centre; 0.01 degree of latitude is about 1.11 km.
const HERE = { lat: 26.85, lng: 80.95 };
const near = `${HERE.lat},${HERE.lng}`;

const pincodeDelivery = (enabled = true) => ({
  enabled,
  area: { type: 'pincodes', pincodes: ['226001'] },
  feePaise: 3000,
  freeAbovePaise: 50000,
  minOrderPaise: 10000,
  etaMinutes: 45,
  cutoffTime: null,
});

describe('PharmacyPublicService (PH-31)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let categories: Model<PharmacyCategory>;
  let service: PharmacyPublicService;

  const make = (
    name: string,
    over: Record<string, unknown> = {},
    pinOffsetLat: number | null = null,
  ) =>
    shops.create({
      unitId: new Types.ObjectId(),
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name,
      phone: '+919876543210',
      addressLine: '12 Market Road',
      city: 'Lucknow',
      state: 'Uttar Pradesh',
      pincode: '226001',
      ...(pinOffsetLat === null
        ? {}
        : { location: { type: 'Point', coordinates: [HERE.lng, HERE.lat + pinOffsetLat] } }),
      licence: { number: 'UP/1', documentUrl: null },
      hours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
      delivery: pincodeDelivery(),
      pickupEnabled: true,
      commissionPercent: 25,
      isOpen: true,
      isListed: true,
      isDemo: true,
      ...over,
    });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph31' }).asPromise();
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([shops.init(), products.init(), categories.init()]);
    service = new PharmacyPublicService(shops, products, categories);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([shops.deleteMany({}), products.deleteMany({}), categories.deleteMany({})]);
  });

  const list = (q: Record<string, unknown> = {}) => service.list(q, NOW);
  const names = async (q: Record<string, unknown> = {}) => (await list(q)).items.map((s) => s.name);

  it('lists only published shops', async () => {
    await make('Listed');
    await make('Unlisted', { isListed: false });
    expect(await names()).toEqual(['Listed']);
    await expect(service.one('unlisted')).rejects.toBeInstanceOf(AppException);
  });

  it('orders nearest first, shops without a pin after, then by name', async () => {
    await make('Far', {}, 0.1);
    await make('Zulu no pin');
    await make('Near', {}, 0.01);
    await make('Alpha no pin');
    await make('Mid', {}, 0.05);
    const withNear = await names({ near, radiusKm: '50' });
    expect(withNear.slice(0, 3)).toEqual(['Near', 'Mid', 'Far']);
    // Without near there is no distance: all open, so by name.
    expect(await names()).toEqual(['Alpha no pin', 'Far', 'Mid', 'Near', 'Zulu no pin']);
  });

  it('shops without a pin come after pinned ones and only when they deliver here', async () => {
    await make('Pinned', {}, 0.01);
    await make('No pin delivers');
    await make('No pin other area', {
      delivery: { ...pincodeDelivery(), area: { type: 'pincodes', pincodes: ['110001'] } },
    });
    expect(await names({ near, pincode: '226001' })).toEqual(['Pinned', 'No pin delivers']);
  });

  it('commission has no effect on the order', async () => {
    await make('Nearer', { commissionPercent: 0 }, 0.01);
    await make('Farther', { commissionPercent: 100 }, 0.02);
    expect(await names({ near })).toEqual(['Nearer', 'Farther']);
  });

  it('sort or any unknown parameter is a 400', async () => {
    for (const bad of [{ sort: 'commission' }, { boost: 'true' }, { paid: '1' }]) {
      await expect(list(bad)).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
    }
  });

  it('computes distance to one decimal, and leaves it null without near', async () => {
    await make('Pinned', {}, 0.045);
    const [withNear] = (await list({ near })).items;
    expect(withNear?.distanceKm).toBe(5);
    const [without] = (await list()).items;
    expect(without?.distanceKm).toBeNull();
  });

  it('keeps shops in the radius, drops the ones outside it, unless they deliver here', async () => {
    await make('Inside', {}, 0.05);
    await make('Outside', {}, 0.5);
    await make('Outside delivers', {
      location: { type: 'Point', coordinates: [HERE.lng, HERE.lat + 0.5] },
      delivery: {
        enabled: true,
        area: { type: 'radius', radiusKm: 100 },
        feePaise: 0,
        freeAbovePaise: null,
        minOrderPaise: 0,
        etaMinutes: 90,
        cutoffTime: null,
      },
    });
    expect(await names({ near, radiusKm: '10' })).toEqual(['Inside', 'Outside delivers']);
  });

  it('open follows the switch and the hours, in IST, at the boundaries', async () => {
    await make('Open');
    await make('Switched off', { isOpen: false });
    const at = async (iso: string) =>
      Object.fromEntries((await service.list({}, new Date(iso))).items.map((s) => [s.name, s]));

    const noon = await at('2026-11-30T12:00:00+05:30');
    expect(noon['Open']).toMatchObject({ open: true, closesAt: '21:00', opensAt: null });
    expect(noon['Switched off']).toMatchObject({ open: false, closesAt: null });

    expect((await at('2026-11-30T08:59:00+05:30'))['Open']).toMatchObject({
      open: false,
      opensAt: new Date('2026-11-30T09:00:00+05:30').toISOString(),
    });
    expect((await at('2026-11-30T09:00:00+05:30'))['Open']?.open).toBe(true);
    expect((await at('2026-11-30T21:00:00+05:30'))['Open']?.open).toBe(false);
    // Sunday has no hours.
    expect((await at('2026-11-29T12:00:00+05:30'))['Open']?.open).toBe(false);
  });

  it('openNow keeps only open shops', async () => {
    await make('Open');
    await make('Closed', { isOpen: false });
    expect(await names({ openNow: 'true' })).toEqual(['Open']);
  });

  it('deliversToYou is null without pincode or near, and decided by pincode', async () => {
    await make('Pin shop');
    await make('Off', { delivery: pincodeDelivery(false) });
    expect((await list()).items.every((s) => s.deliversToYou === null)).toBe(true);
    const yes = await list({ pincode: '226001' });
    expect(Object.fromEntries(yes.items.map((s) => [s.name, s.deliversToYou]))).toEqual({
      'Pin shop': true,
      Off: false,
    });
    const other = await list({ pincode: '110001' });
    expect(other.items.find((s) => s.name === 'Pin shop')?.deliversToYou).toBe(false);
  });

  it('deliversTo by radius uses the distance, and is unknown when it cannot be told', () => {
    const radius = { delivery: { enabled: true, area: { type: 'radius' as const, radiusKm: 5 } } };
    const d = (km: number | null, pin?: string, hasNear = true) =>
      deliversTo(radius as never, km, pin, hasNear);
    expect(d(4.9)).toBe(true);
    expect(d(5)).toBe(true);
    expect(d(5.1)).toBe(false);
    expect(d(null)).toBeNull();
    expect(d(null, '226001', false)).toBeNull();
    expect(d(1, undefined, false)).toBeNull();
    const pins = {
      delivery: { enabled: true, area: { type: 'pincodes' as const, pincodes: ['226001'] } },
    };
    expect(deliversTo(pins as never, 1, undefined, true)).toBeNull();
    expect(deliversTo(pins as never, null, '226001', false)).toBe(true);
  });

  it('city matches without regard to case; q matches the shop name or a product it sells', async () => {
    const a = await make('Aarogya');
    const b = await make('Bhavya');
    await make('Chennai Meds', { city: 'Chennai' });
    expect(await names({ city: 'lucknow' })).toEqual(['Aarogya', 'Bhavya']);
    expect(await names({ q: 'aaro' })).toEqual(['Aarogya']);

    const sells = (unitId: Types.ObjectId, extra: Record<string, unknown> = {}) =>
      products.create({
        unitId,
        name: 'Paracetamol 500',
        brand: 'Calpol',
        form: 'tablet',
        mrpPaise: 3000,
        pricePaise: 2800,
        stock: 5,
        active: true,
        ...extra,
      });
    await sells(b.unitId);
    expect(await names({ q: 'calpol' })).toEqual(['Bhavya']);
    // Hidden or sold-out products do not count.
    await products.deleteMany({});
    await sells(b.unitId, { active: false });
    await sells(a.unitId, { stock: 0 });
    expect(await names({ q: 'paracetamol' })).toEqual([]);
  });

  it('a q with regex characters is taken literally', async () => {
    await make('Plain');
    expect(await names({ q: '.*' })).toEqual([]);
  });

  it('pages with an opaque cursor: no repeats, no gaps, and a bad cursor is a 400', async () => {
    for (const n of ['A', 'B', 'C', 'D', 'E']) await make(`Shop ${n}`);
    const p1 = await list({ limit: '2' });
    expect(p1.items.map((s) => s.name)).toEqual(['Shop A', 'Shop B']);
    const p2 = await list({ limit: '2', cursor: p1.nextCursor });
    expect(p2.items.map((s) => s.name)).toEqual(['Shop C', 'Shop D']);
    const p3 = await list({ limit: '2', cursor: p2.nextCursor });
    expect(p3.items.map((s) => s.name)).toEqual(['Shop E']);
    expect(p3.nextCursor).toBeNull();
    await expect(list({ cursor: 'junk' })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED' },
    });
  });

  it('the card carries fee, eta, minimum and delivery options', async () => {
    await make('Card');
    const [c] = (await list()).items;
    expect(c).toMatchObject({
      deliveryEnabled: true,
      pickupEnabled: true,
      deliveryFeePaise: 3000,
      freeDeliveryAbovePaise: 50000,
      minOrderPaise: 10000,
      etaMinutes: 45,
    });
  });

  it('never leaks internal fields, in the list or on the page', async () => {
    await make('Secret');
    const [card] = (await list()).items;
    const page = await service.one('secret');
    for (const out of [card, page]) {
      const json = JSON.stringify(out);
      for (const key of ['isListed', 'isDemo', 'commissionPercent', 'unitId', '_id', '__v']) {
        expect(json).not.toContain(`"${key}"`);
      }
      expect(json).not.toContain('commission');
    }
    expect(Object.keys(card ?? {}).sort()).toEqual(
      [
        'area',
        'city',
        'closesAt',
        'deliveryEnabled',
        'deliveryFeePaise',
        'deliversToYou',
        'distanceKm',
        'etaMinutes',
        'freeDeliveryAbovePaise',
        'id',
        'logoUrl',
        'minOrderPaise',
        'name',
        'open',
        'opensAt',
        'pickupEnabled',
        'slug',
      ].sort(),
    );
  });

  describe('a shop page', () => {
    it('has the profile, hours, licence number, and only categories with visible products', async () => {
      const shop = await make('Page shop', { about: 'Open late', phone: '' }, 0.01);
      const vit = await categories.create({
        unitId: shop.unitId,
        name: 'Vitamins',
        slug: 'vitamins',
        order: 1,
      });
      const pain = await categories.create({
        unitId: shop.unitId,
        name: 'Pain relief',
        slug: 'pain-relief',
        order: 0,
      });
      await categories.create({ unitId: shop.unitId, name: 'Empty', slug: 'empty', order: 2 });
      await categories.create({
        unitId: shop.unitId,
        name: 'Hidden cat',
        slug: 'hidden-cat',
        order: 3,
        active: false,
      });
      const prod = (categoryId: Types.ObjectId, active: boolean) =>
        products.create({
          unitId: shop.unitId,
          categoryId,
          name: 'P',
          form: 'tablet',
          mrpPaise: 100,
          pricePaise: 90,
          stock: 0,
          active,
        });
      await prod(vit._id, true);
      await prod(vit._id, true);
      await prod(vit._id, false);
      await prod(pain._id, false);

      const page = await service.one('page-shop');
      expect(page).toMatchObject({
        name: 'Page shop',
        about: 'Open late',
        phone: null,
        addressLine: '12 Market Road',
        pincode: '226001',
        location: [HERE.lng, HERE.lat + 0.01],
        drugLicenceNumber: 'UP/1',
        codEnabled: false,
        distanceKm: null,
        deliversToYou: null,
      });
      expect(page.hours).toHaveLength(6);
      expect(page.categories).toEqual([
        { id: vit._id.toHexString(), name: 'Vitamins', slug: 'vitamins', productCount: 2 },
      ]);
    });

    it('a shop with no pin has location null; an unknown slug is a 404', async () => {
      await make('No pin');
      expect((await service.one('no-pin')).location).toBeNull();
      await expect(service.one('nobody')).rejects.toMatchObject({ status: 404 });
    });
  });

  it('haversine is about 111 km per degree of latitude', () => {
    expect(haversineKm(HERE, { lat: HERE.lat + 1, lng: HERE.lng })).toBeCloseTo(111.2, 0);
  });
});
