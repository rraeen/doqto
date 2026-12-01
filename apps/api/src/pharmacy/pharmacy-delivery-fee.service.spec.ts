import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { PharmacyCartService } from './pharmacy-cart.service';
import { PharmacyPublicService } from './pharmacy-public.service';
import { GEOCODE_TIMEOUT_MS, PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';
import {
  PharmacyPlatformConfig,
  PharmacyPlatformConfigSchema,
} from './pharmacy-platform-config.schema';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

const NOW = new Date('2026-11-30T12:00:00+05:30');
const admin = { id: new Types.ObjectId().toHexString(), name: 'Admin' };
const SLABS = [
  { upToKm: 2, feePaise: 2000 },
  { upToKm: 5, feePaise: 4000 },
];
// 0.01, 0.037 and 0.2 degrees of longitude east of the shop are about 1, 3.7 and 20 km.
const SHOP_PIN = { type: 'Point', coordinates: [80.9, 26.8] };
const at = (dLng: number) => ({
  type: 'Point' as const,
  coordinates: [80.9 + dLng, 26.8] as [number, number],
});

describe('PharmacyDeliveryFeeService and cart fee by distance (PH-100)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let config: Model<PharmacyPlatformConfig>;
  let carts: Model<PharmacyCart>;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let categories: Model<PharmacyCategory>;
  const audits: Record<string, unknown>[] = [];
  let geocoder: { geocode: jest.Mock };
  let fees: PharmacyDeliveryFeeService;
  let cart: PharmacyCartService;
  let addressLocation: ReturnType<typeof at> | null = at(0.01);
  const me = new Types.ObjectId().toHexString();
  const unit = new Types.ObjectId();

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph100' }).asPromise();
    config = conn.model(PharmacyPlatformConfig.name, PharmacyPlatformConfigSchema);
    carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([config.init(), carts.init(), shops.init(), products.init()]);
    geocoder = { geocode: jest.fn() };
    fees = new PharmacyDeliveryFeeService(
      config,
      { record: (e: Record<string, unknown>) => Promise.resolve(void audits.push(e)) } as never,
      geocoder as never,
    );
    const addresses = {
      ownedForOrder: (_u: string, id: string) =>
        id === '0'.repeat(24)
          ? Promise.reject(new Error('not found'))
          : Promise.resolve({ id, location: addressLocation }),
    };
    cart = new PharmacyCartService(carts, shops, products, categories, fees, addresses as never);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [config, carts, shops, products].map((m) => (m as Model<unknown>).deleteMany({})),
    );
    audits.length = 0;
    addressLocation = at(0.01);
    geocoder.geocode.mockReset();
  });

  const seedCart = async (freeAbovePaise: number | null = null) => {
    await shops.create({
      unitId: unit,
      slug: 'fee-shop',
      name: 'Fee Shop',
      phone: '+919876543210',
      addressLine: '1 Road',
      city: 'Lucknow',
      state: 'UP',
      pincode: '226001',
      location: SHOP_PIN,
      licence: { number: 'UP/1', documentUrl: null },
      hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' })),
      delivery: {
        enabled: true,
        area: { type: 'pincodes', pincodes: ['226001'] },
        feePaise: 999, // the shop's own fee is no longer used
        freeAbovePaise,
        minOrderPaise: 0,
        etaMinutes: 30,
        cutoffTime: null,
      },
      pickupEnabled: true,
      commissionPercent: 10,
      isOpen: true,
      isListed: true,
      isDemo: true,
    });
    const p = await products.create({
      unitId: unit,
      name: 'Item',
      form: 'tablet',
      mrpPaise: 5000,
      pricePaise: 4000,
      gstPercent: 12,
      stock: 10,
      lowStockAt: 1,
      active: true,
    });
    await carts.create({
      userId: new Types.ObjectId(me),
      unitId: unit,
      items: [{ productId: p._id, qty: 1 }],
    });
  };
  const addr = new Types.ObjectId().toHexString();

  it('has one default slab until an admin saves, then keeps who and when, and audits', async () => {
    const d = await fees.get();
    expect(d.slabs).toHaveLength(1);
    expect(d.updatedAt).toBeNull();
    const saved = await fees.set(admin, { slabs: SLABS, reason: 'City rate change' });
    expect(saved.slabs).toEqual(SLABS);
    expect(saved.updatedBy).toBe('Admin');
    expect(saved.updatedAt).not.toBeNull();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'pharmacy.delivery_fees_set',
      actorUserId: admin.id,
      after: { slabs: SLABS },
    });
    expect(await fees.fromFeePaise()).toBe(2000);
  });

  it('refuses a fee change without a reason and leaves an order fee as it was (FN-03)', async () => {
    const orders = conn.collection('pharmacyOrders');
    await orders.insertOne({
      number: 'PH-KEEP',
      bill: { deliveryFeePaise: 3000 },
      phone: '+919876543210',
      address: { line1: '12 Lake Road' },
    });
    await expect(fees.set(admin, { slabs: SLABS })).rejects.toMatchObject({ status: 400 });
    await expect(fees.set(admin, { slabs: SLABS, reason: 'no' })).rejects.toMatchObject({
      status: 400,
    });
    await fees.set(admin, { slabs: [{ upToKm: 8, feePaise: 9000 }], reason: 'City rate change' });
    expect(await orders.findOne({ number: 'PH-KEEP' })).toMatchObject({
      bill: { deliveryFeePaise: 3000 },
    });
    expect(audits.at(-1)).toMatchObject({
      before: { slabs: expect.any(Array) },
      after: { reason: 'City rate change', slabs: [{ upToKm: 8, feePaise: 9000 }] },
    });
  });

  it('refuses invalid slabs and saves nothing', async () => {
    for (const slabs of [
      [],
      [
        { upToKm: 5, feePaise: 1 },
        { upToKm: 5, feePaise: 2 },
      ],
      [{ upToKm: 5, feePaise: 1.5 }],
    ]) {
      await expect(fees.set(admin, { slabs })).rejects.toMatchObject({ status: 400 });
    }
    expect(audits).toHaveLength(0);
    expect((await fees.get()).updatedAt).toBeNull();
  });

  it('quotes by straight-line distance, with the unknown and too-far cases', async () => {
    await fees.set(admin, { slabs: SLABS, reason: 'City rate change' });
    expect(await fees.quote({ location: SHOP_PIN as never }, { location: at(0.01) })).toMatchObject(
      {
        fee: { feePaise: 2000, distanceKnown: true },
      },
    );
    const mid = await fees.quote({ location: SHOP_PIN as never }, { location: at(0.037) });
    expect(mid.fee?.feePaise).toBe(4000);
    expect(mid.distanceKm).toBeGreaterThan(2);
    expect(
      (await fees.quote({ location: SHOP_PIN as never }, { location: at(0.2) })).fee,
    ).toBeNull();
    expect(await fees.quote({ location: SHOP_PIN as never }, { location: null })).toMatchObject({
      fee: { feePaise: 2000, distanceKnown: false },
      distanceKm: null,
    });
  });

  it('geocodes an address without a pin, gives up on a miss, an error or a slow geocoder', async () => {
    const a = { line1: '1 Road', city: 'Lucknow', state: 'UP', pincode: '226001' };
    geocoder.geocode.mockResolvedValueOnce([
      { lat: 26.8, lng: 80.9, label: 'x', precision: 'exact' },
    ]);
    expect(await fees.geocode(a)).toEqual({ type: 'Point', coordinates: [80.9, 26.8] });
    geocoder.geocode.mockResolvedValueOnce([]);
    expect(await fees.geocode(a)).toBeNull();
    geocoder.geocode.mockRejectedValueOnce(new Error('down'));
    expect(await fees.geocode(a)).toBeNull();
    jest.useFakeTimers();
    geocoder.geocode.mockReturnValueOnce(new Promise(() => undefined));
    const slow = fees.geocode(a);
    await jest.advanceTimersByTimeAsync(GEOCODE_TIMEOUT_MS + 1);
    expect(await slow).toBeNull();
    jest.useRealTimers();
  });

  it('cart: the fee follows the address distance, never the shop fee or the client', async () => {
    await fees.set(admin, { slabs: SLABS, reason: 'City rate change' });
    await seedCart();
    // Without an address: the first slab ("from"), and no delivery block.
    let c = await cart.get(me, {}, NOW);
    expect(c.bill.deliveryFeePaise).toBe(2000);
    expect(c.delivery ?? null).toBeNull();
    // Near.
    c = await cart.get(me, { addressId: addr }, NOW);
    expect(c.bill).toMatchObject({ deliveryFeePaise: 2000, totalPaise: 6000 });
    expect(c.delivery).toMatchObject({ deliverable: true, distanceKnown: true });
    // 2 to 5 km.
    addressLocation = at(0.037);
    c = await cart.get(me, { addressId: addr }, NOW);
    expect(c.bill.deliveryFeePaise).toBe(4000);
    // Pickup has no fee.
    expect(
      (await cart.get(me, { fulfilment: 'pickup', addressId: addr }, NOW)).bill.deliveryFeePaise,
    ).toBe(0);
  });

  it('cart: free-above still waives it; unknown location uses the first slab; too far blocks', async () => {
    await fees.set(admin, { slabs: SLABS, reason: 'City rate change' });
    await seedCart(4000);
    addressLocation = at(0.037);
    let c = await cart.get(me, { addressId: addr }, NOW);
    expect(c.bill).toMatchObject({ deliveryFeePaise: 0, freeDeliveryApplied: true });
    await shops.updateOne({ unitId: unit }, { $set: { 'delivery.freeAbovePaise': null } });
    addressLocation = null;
    c = await cart.get(me, { addressId: addr }, NOW);
    expect(c.bill.deliveryFeePaise).toBe(2000);
    expect(c.delivery).toMatchObject({ distanceKnown: false, deliverable: true, distanceKm: null });
    addressLocation = at(0.2);
    c = await cart.get(me, { addressId: addr }, NOW);
    expect(c.delivery?.deliverable).toBe(false);
    expect(c.blockers).toContain('outside_radius');
    expect(c.canCheckout).toBe(false);
  });

  it('shop pages show the first slab as the fee ("from"), not the shop fee', async () => {
    await fees.set(admin, { slabs: SLABS, reason: 'City rate change' });
    await seedCart();
    const pub = new PharmacyPublicService(shops, products, categories, fees);
    expect((await pub.one('fee-shop')).deliveryFeePaise).toBe(2000);
    expect((await pub.list({}, NOW)).items[0]?.deliveryFeePaise).toBe(2000);
  });

  it("cart: another patient's or unknown address is refused", async () => {
    await seedCart();
    await expect(cart.get(me, { addressId: '0'.repeat(24) }, NOW)).rejects.toBeDefined();
    await expect(cart.get(me, { addressId: 'nope' }, NOW)).rejects.toMatchObject({ status: 400 });
  });
});
