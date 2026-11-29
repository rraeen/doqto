import { PharmacyCartSchema as CartContract } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { PharmacyCartService } from './pharmacy-cart.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

// Monday 2026-11-30 12:00 IST: inside the shop's hours.
const NOW = new Date('2026-11-30T12:00:00+05:30');

describe('PharmacyCartService (PH-33)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let carts: Model<PharmacyCart>;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let categories: Model<PharmacyCategory>;
  let service: PharmacyCartService;
  const me = new Types.ObjectId().toHexString();
  const other = new Types.ObjectId().toHexString();
  const unitA = new Types.ObjectId();
  const unitB = new Types.ObjectId();

  const shop = (unitId: Types.ObjectId, slug: string, over: Record<string, unknown> = {}) =>
    shops.create({
      unitId,
      slug,
      name: `Shop ${slug}`,
      phone: '+919876543210',
      addressLine: '12 Market Road',
      city: 'Lucknow',
      state: 'UP',
      pincode: '226001',
      licence: { number: 'UP/1', documentUrl: null },
      // Open all day, every day, so calls that use the real clock (add, update) do not depend
      // on when the suite runs. Tests of the hours pass their own time and set their own hours.
      hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' })),
      delivery: {
        enabled: true,
        area: { type: 'pincodes', pincodes: ['226001'] },
        feePaise: 3000,
        freeAbovePaise: 50000,
        minOrderPaise: 10000,
        etaMinutes: 30,
        cutoffTime: null,
      },
      pickupEnabled: true,
      commissionPercent: 20,
      isOpen: true,
      isListed: true,
      isDemo: true,
      ...over,
    });

  const product = (unitId: Types.ObjectId, name: string, over: Record<string, unknown> = {}) =>
    products.create({
      unitId,
      name,
      form: 'tablet',
      mrpPaise: 5000,
      pricePaise: 4000,
      gstPercent: 12,
      stock: 30,
      lowStockAt: 5,
      active: true,
      ...over,
    });

  const id = (d: { _id: Types.ObjectId }) => d._id.toHexString();
  const get = (user = me, q: Record<string, unknown> = {}) => service.get(user, q, NOW);
  const conflictOf = async (p: Promise<unknown>) => {
    const e = (await p.then(
      () => null,
      (err: unknown) => err,
    )) as { status: number; response: { code: string; details: Record<string, unknown> } } | null;
    expect(e?.status).toBe(409);
    expect(e?.response.code).toBe('CONFLICT');
    return e!.response.details;
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph33' }).asPromise();
    carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([carts.init(), shops.init(), products.init(), categories.init()]);
    service = new PharmacyCartService(carts, shops, products, categories);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [carts, shops, products, categories].map((m) => (m as Model<unknown>).deleteMany({})),
    );
    await shop(unitA, 'shop-a');
    await shop(unitB, 'shop-b');
  });

  it('an empty cart has no shop, the empty blocker and a zero bill', async () => {
    const c = await get();
    expect(CartContract.safeParse(c).success).toBe(true);
    expect(c).toMatchObject({
      shop: null,
      lines: [],
      blockers: ['empty'],
      canCheckout: false,
      itemCount: 0,
      bill: { itemsPaise: 0, totalPaise: 0 },
    });
  });

  it('adds a product, and adding again accumulates', async () => {
    const p = await product(unitA, 'Paracetamol');
    await service.add(me, { productId: id(p) });
    const c = await service.add(me, { productId: id(p), qty: 2 });
    expect(CartContract.safeParse(c).success).toBe(true);
    expect(c.shop).toMatchObject({ slug: 'shop-a', open: true });
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({ qty: 3, pricePaise: 4000, linePaise: 12000, issue: null });
    expect(c.itemCount).toBe(3);
  });

  it('updates the quantity, and the line limits are enforced', async () => {
    const p = await product(unitA, 'Item', { stock: 8 });
    await service.add(me, { productId: id(p) });
    const c = await service.update(me, id(p), { qty: 8 });
    expect(c.lines[0]?.qty).toBe(8);
    const d = await conflictOf(service.update(me, id(p), { qty: 9 }));
    expect(d).toMatchObject({ reason: 'not_enough_stock', availableQty: 8, productId: id(p) });
    await expect(service.update(me, id(p), { qty: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(service.update(me, id(p), { qty: 21 })).rejects.toMatchObject({ status: 400 });
    await expect(
      service.update(me, id(await product(unitA, 'Not in cart')), { qty: 1 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('caps a line at 20 even when there is more stock, and reports what can still be added', async () => {
    const p = await product(unitA, 'Plenty', { stock: 500 });
    await service.add(me, { productId: id(p), qty: 18 });
    const d = await conflictOf(service.add(me, { productId: id(p), qty: 5 }));
    expect(d).toMatchObject({ reason: 'not_enough_stock', availableQty: 2 });
    expect((await get()).lines[0]?.qty).toBe(18);
  });

  it('refuses more than the stock on add', async () => {
    const p = await product(unitA, 'Few', { stock: 3 });
    const d = await conflictOf(service.add(me, { productId: id(p), qty: 4 }));
    expect(d).toMatchObject({ reason: 'not_enough_stock', availableQty: 3, productId: id(p) });
    expect((await get()).lines).toHaveLength(0);
  });

  it('refuses a sold-out product as unavailable and a prescription product as Rx', async () => {
    const out = await product(unitA, 'Gone', { stock: 0 });
    const rx = await product(unitA, 'Rx', { prescriptionRequired: true });
    expect(await conflictOf(service.add(me, { productId: id(out) }))).toMatchObject({
      reason: 'unavailable',
    });
    expect(await conflictOf(service.add(me, { productId: id(rx) }))).toMatchObject({
      reason: 'prescription_required',
    });
    expect((await get()).lines).toHaveLength(0);
  });

  it('a hidden product or one of an unlisted shop is 404 on add; a malformed id is 400', async () => {
    const hidden = await product(unitA, 'Hidden', { active: false });
    const cat = await categories.create({
      unitId: unitA,
      name: 'H',
      slug: 'h',
      order: 0,
      active: false,
    });
    const inCat = await product(unitA, 'In hidden category', { categoryId: cat._id });
    const unlisted = new Types.ObjectId();
    await shop(unlisted, 'shop-off', { isListed: false });
    const off = await product(unlisted, 'Off shop');
    for (const pid of [id(hidden), id(inCat), id(off), new Types.ObjectId().toHexString()]) {
      await expect(service.add(me, { productId: pid })).rejects.toMatchObject({ status: 404 });
    }
    // A malformed id is a validation error.
    await expect(service.add(me, { productId: 'nope' })).rejects.toMatchObject({ status: 400 });
  });

  it('validates the body: unknown fields, no client prices', async () => {
    const p = await product(unitA, 'X');
    await expect(service.add(me, { productId: id(p), pricePaise: 1 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.add(me, { qty: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it('one shop per cart: another shop is a different_shop conflict that replace resolves', async () => {
    const a1 = await product(unitA, 'A1');
    const a2 = await product(unitA, 'A2');
    const b1 = await product(unitB, 'B1');
    await service.add(me, { productId: id(a1) });
    await service.add(me, { productId: id(a2), qty: 2 });

    const d = await conflictOf(service.add(me, { productId: id(b1) }));
    expect(d).toEqual({
      reason: 'different_shop',
      currentShop: { slug: 'shop-a', name: 'Shop shop-a' },
      requestedShop: { slug: 'shop-b', name: 'Shop shop-b' },
      currentItemCount: 2,
    });
    // Nothing changed.
    expect((await get()).shop?.slug).toBe('shop-a');

    const c = await service.add(me, { productId: id(b1), replace: true });
    expect(c.shop?.slug).toBe('shop-b');
    expect(c.lines.map((l) => l.name)).toEqual(['B1']);
    expect(await carts.countDocuments({ userId: new Types.ObjectId(me) })).toBe(1);
  });

  it('remove drops a line, an unknown line is no error, and the last line empties the cart', async () => {
    const a1 = await product(unitA, 'A1');
    const a2 = await product(unitA, 'A2');
    await service.add(me, { productId: id(a1) });
    await service.add(me, { productId: id(a2) });
    expect((await service.remove(me, id(a1))).lines.map((l) => l.name)).toEqual(['A2']);
    expect((await service.remove(me, id(a1))).lines).toHaveLength(1);
    expect((await service.remove(me, 'not-an-id')).lines).toHaveLength(1);
    const c = await service.remove(me, id(a2));
    expect(c).toMatchObject({ shop: null, blockers: ['empty'] });
    expect(await carts.countDocuments()).toBe(0);
  });

  it('clear empties the cart and can be repeated', async () => {
    await service.add(me, { productId: id(await product(unitA, 'A1')) });
    expect((await service.clear(me)).lines).toEqual([]);
    expect((await service.clear(me)).lines).toEqual([]);
  });

  describe('put replaces the whole cart', () => {
    it('sets the lines of one shop, and an empty list clears', async () => {
      const a1 = await product(unitA, 'A1');
      const a2 = await product(unitA, 'A2');
      const c = await service.put(me, {
        shopSlug: 'shop-a',
        items: [
          { productId: id(a1), qty: 2 },
          { productId: id(a2), qty: 1 },
        ],
      });
      expect(c.lines.map((l) => [l.name, l.qty])).toEqual([
        ['A1', 2],
        ['A2', 1],
      ]);
      const again = await service.put(me, {
        shopSlug: 'shop-a',
        items: [{ productId: id(a2), qty: 4 }],
      });
      expect(again.lines.map((l) => [l.name, l.qty])).toEqual([['A2', 4]]);
      expect((await service.put(me, { shopSlug: 'shop-a', items: [] })).lines).toEqual([]);
    });

    it('conflicts with another shop unless replace, rejects foreign products and unknown shops', async () => {
      const a1 = await product(unitA, 'A1');
      const b1 = await product(unitB, 'B1');
      await service.add(me, { productId: id(a1) });
      expect(
        await conflictOf(
          service.put(me, { shopSlug: 'shop-b', items: [{ productId: id(b1), qty: 1 }] }),
        ),
      ).toMatchObject({ reason: 'different_shop', currentItemCount: 1 });
      const c = await service.put(me, {
        shopSlug: 'shop-b',
        items: [{ productId: id(b1), qty: 1 }],
        replace: true,
      });
      expect(c.shop?.slug).toBe('shop-b');
      await expect(
        service.put(me, {
          shopSlug: 'shop-b',
          items: [{ productId: id(a1), qty: 1 }],
          replace: true,
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(service.put(me, { shopSlug: 'nobody', items: [] })).rejects.toMatchObject({
        status: 404,
      });
    });

    it('applies the same Rx and stock rules', async () => {
      const rx = await product(unitA, 'Rx', { prescriptionRequired: true });
      const few = await product(unitA, 'Few', { stock: 2 });
      expect(
        await conflictOf(
          service.put(me, { shopSlug: 'shop-a', items: [{ productId: id(rx), qty: 1 }] }),
        ),
      ).toMatchObject({ reason: 'prescription_required' });
      expect(
        await conflictOf(
          service.put(me, { shopSlug: 'shop-a', items: [{ productId: id(few), qty: 3 }] }),
        ),
      ).toMatchObject({ reason: 'not_enough_stock', availableQty: 2 });
    });
  });

  describe('every read re-checks price, stock and visibility', () => {
    it('uses today price, not the price when it was added', async () => {
      const p = await product(unitA, 'Repriced', { pricePaise: 4000 });
      await service.add(me, { productId: id(p), qty: 2 });
      await products.updateOne({ _id: p._id }, { pricePaise: 3500, mrpPaise: 6000 });
      const c = await get();
      expect(c.lines[0]).toMatchObject({ pricePaise: 3500, mrpPaise: 6000, linePaise: 7000 });
      expect(c.bill.itemsPaise).toBe(7000);
      // The cart document holds only ids and quantities.
      const raw = await carts.findOne().lean();
      expect(JSON.stringify(raw)).not.toMatch(/price|4000|3500/i);
    });

    it('marks a line out of stock, or short, and leaves it out of the bill', async () => {
      const a = await product(unitA, 'Will sell out', { pricePaise: 6000 });
      const b = await product(unitA, 'Will run short', { pricePaise: 7000 });
      const ok = await product(unitA, 'Fine', { pricePaise: 5000 });
      await service.add(me, { productId: id(a), qty: 2 });
      await service.add(me, { productId: id(b), qty: 5 });
      await service.add(me, { productId: id(ok), qty: 2 });
      await products.updateOne({ _id: a._id }, { stock: 0 });
      await products.updateOne({ _id: b._id }, { stock: 3 });
      const c = await get();
      const by = Object.fromEntries(c.lines.map((l) => [l.name, l]));
      expect(by['Will sell out']).toMatchObject({ issue: 'out_of_stock', availableQty: 0 });
      expect(by['Will run short']).toMatchObject({ issue: 'not_enough_stock', availableQty: 3 });
      expect(by['Fine']?.issue).toBeNull();
      expect(c.bill.itemsPaise).toBe(10000);
      expect(c.blockers).toContain('unavailable_items');
      expect(c.canCheckout).toBe(false);
    });

    it('a hidden product, a hidden category or a product turned prescription-only becomes a marked line', async () => {
      const cat = await categories.create({ unitId: unitA, name: 'C', slug: 'c', order: 0 });
      const hidden = await product(unitA, 'Hidden later');
      const inCat = await product(unitA, 'Category hidden later', { categoryId: cat._id });
      const rx = await product(unitA, 'Rx later');
      for (const p of [hidden, inCat, rx]) await service.add(me, { productId: id(p) });
      await products.updateOne({ _id: hidden._id }, { active: false });
      await categories.updateOne({ _id: cat._id }, { active: false });
      await products.updateOne({ _id: rx._id }, { prescriptionRequired: true });
      const by = Object.fromEntries((await get()).lines.map((l) => [l.name, l.issue]));
      expect(by).toEqual({
        'Hidden later': 'unavailable',
        'Category hidden later': 'unavailable',
        'Rx later': 'prescription_required',
      });
    });

    it('a shop that is unpublished reads as unavailable and closed', async () => {
      const p = await product(unitA, 'P');
      await service.add(me, { productId: id(p), qty: 4 });
      await shops.updateOne({ unitId: unitA }, { isListed: false });
      const c = await get();
      expect(c.shop?.open).toBe(false);
      expect(c.lines[0]?.issue).toBe('unavailable');
      expect(c.blockers).toEqual(expect.arrayContaining(['unavailable_items', 'shop_closed']));
      expect(c.canCheckout).toBe(false);
    });
  });

  describe('the bill and the blockers', () => {
    it('adds the delivery fee below the free-delivery amount; GST is inside the price', async () => {
      const p = await product(unitA, 'Bill', { pricePaise: 4000, gstPercent: 12 });
      await service.add(me, { productId: id(p), qty: 4 });
      const c = await get();
      expect(c.bill).toMatchObject({
        itemsPaise: 16000,
        deliveryFeePaise: 3000,
        gstIncludedPaise: 1714,
        totalPaise: 19000,
        mrpTotalPaise: 20000,
        freeDeliveryApplied: false,
        amountToFreeDeliveryPaise: 34000,
        amountToMinimumPaise: 0,
      });
      expect(c.blockers).toEqual([]);
      expect(c.canCheckout).toBe(true);
    });

    it('delivery is free from the threshold', async () => {
      const p = await product(unitA, 'Big', { pricePaise: 12500, mrpPaise: 12500 });
      await service.add(me, { productId: id(p), qty: 4 });
      expect((await get()).bill).toMatchObject({
        itemsPaise: 50000,
        deliveryFeePaise: 0,
        totalPaise: 50000,
        freeDeliveryApplied: true,
      });
    });

    it('below the minimum order blocks checkout and says how much is missing', async () => {
      const p = await product(unitA, 'Small', { pricePaise: 4000 });
      await service.add(me, { productId: id(p), qty: 1 });
      const c = await get();
      expect(c.bill.amountToMinimumPaise).toBe(6000);
      expect(c.blockers).toEqual(['below_minimum']);
      expect(c.canCheckout).toBe(false);
    });

    it('pickup has no fee and no minimum', async () => {
      const p = await product(unitA, 'Small', { pricePaise: 4000 });
      await service.add(me, { productId: id(p), qty: 1 });
      const c = await get(me, { fulfilment: 'pickup' });
      expect(c.bill).toMatchObject({
        deliveryFeePaise: 0,
        totalPaise: 4000,
        amountToMinimumPaise: 0,
      });
      expect(c.blockers).toEqual([]);
      await expect(get(me, { fulfilment: 'drone' })).rejects.toMatchObject({ status: 400 });
    });

    it('a closed shop and a shop with delivery off block checkout', async () => {
      const p = await product(unitA, 'P', { pricePaise: 20000 });
      await service.add(me, { productId: id(p), qty: 1 });
      await shops.updateOne({ unitId: unitA }, { isOpen: false });
      expect((await get()).blockers).toEqual(['shop_closed']);
      await shops.updateOne({ unitId: unitA }, { isOpen: true, 'delivery.enabled': false });
      expect((await get()).blockers).toEqual(['delivery_off']);
      expect((await get(me, { fulfilment: 'pickup' })).blockers).toEqual([]);
      // Outside the hours (Monday 22:00 IST) the shop is closed too.
      await shops.updateOne(
        { unitId: unitA },
        {
          'delivery.enabled': true,
          hours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
        },
      );
      const late = await service.get(me, {}, new Date('2026-11-30T22:00:00+05:30'));
      expect(late.blockers).toEqual(['shop_closed']);
      expect(late.shop?.open).toBe(false);
    });

    it('every number in the answer is an integer', async () => {
      const p = await product(unitA, 'Odd', { pricePaise: 3333, gstPercent: 18 });
      await service.add(me, { productId: id(p), qty: 7 });
      const c = await get();
      for (const v of [
        c.bill.itemsPaise,
        c.bill.gstIncludedPaise,
        c.bill.totalPaise,
        c.lines[0]!.linePaise,
      ]) {
        expect(Number.isInteger(v)).toBe(true);
      }
      expect(CartContract.safeParse(c).success).toBe(true);
    });
  });

  it('carts are private: another patient sees and changes only their own', async () => {
    const a1 = await product(unitA, 'A1');
    const b1 = await product(unitB, 'B1');
    await service.add(me, { productId: id(a1), qty: 2 });
    expect((await get(other)).lines).toEqual([]);
    await service.add(other, { productId: id(b1) });
    expect((await get(me)).shop?.slug).toBe('shop-a');
    expect((await get(other)).shop?.slug).toBe('shop-b');
    await service.clear(other);
    expect((await get(me)).lines).toHaveLength(1);
    // One cart per patient.
    expect(await carts.countDocuments()).toBe(1);
  });

  it('the cart has a unique index on the patient and expires when idle', () => {
    const idx = PharmacyCartSchema.indexes();
    expect(idx.find(([k]) => JSON.stringify(k) === '{"userId":1}')?.[1]).toMatchObject({
      unique: true,
    });
    expect(idx.some(([, o]) => typeof o.expireAfterSeconds === 'number')).toBe(true);
  });
});
