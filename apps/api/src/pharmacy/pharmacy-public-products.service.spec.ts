import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { PharmacyPublicProductsService, stockStatusOf } from './pharmacy-public-products.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

const NOW = new Date('2026-11-30T12:00:00+05:30');

describe('PharmacyPublicProductsService (PH-32)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let categories: Model<PharmacyCategory>;
  let service: PharmacyPublicProductsService;
  const unitId = new Types.ObjectId();

  const shop = (over: Record<string, unknown> = {}) =>
    shops.create({
      unitId,
      slug: 'demo-shop',
      name: 'Demo Shop',
      phone: '+919876543210',
      addressLine: '12 Market Road',
      city: 'Lucknow',
      state: 'Uttar Pradesh',
      pincode: '226001',
      licence: { number: 'UP/1', documentUrl: null },
      hours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
      delivery: {
        enabled: true,
        area: { type: 'pincodes', pincodes: ['226001'] },
        feePaise: 0,
        freeAbovePaise: null,
        minOrderPaise: 0,
        etaMinutes: 30,
        cutoffTime: null,
      },
      pickupEnabled: true,
      commissionPercent: 30,
      isOpen: true,
      isListed: true,
      isDemo: true,
      ...over,
    });

  const product = (name: string, over: Record<string, unknown> = {}) =>
    products.create({
      unitId,
      name,
      form: 'tablet',
      mrpPaise: 3000,
      pricePaise: 2700,
      stock: 50,
      lowStockAt: 5,
      active: true,
      isDemo: true,
      sku: `SKU-${name}`,
      hsn: '3004',
      ...over,
    });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph32' }).asPromise();
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([shops.init(), products.init(), categories.init()]);
    service = new PharmacyPublicProductsService(shops, products, categories);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([shops.deleteMany({}), products.deleteMany({}), categories.deleteMany({})]);
    await shop();
  });

  const names = async (q: Record<string, unknown> = {}) =>
    (await service.list('demo-shop', q)).items.map((p) => p.name);

  it('lists visible products by name, with total', async () => {
    await product('Bravo');
    await product('alpha');
    await product('Charlie');
    const page = await service.list('demo-shop', {});
    expect(page.items.map((p) => p.name)).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(page.total).toBe(3);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]?.shopSlug).toBe('demo-shop');
  });

  it('never returns hidden products, or those in a hidden category', async () => {
    const shown = await categories.create({ unitId, name: 'Shown', slug: 'shown', order: 0 });
    const hidden = await categories.create({
      unitId,
      name: 'Hidden',
      slug: 'hidden',
      order: 1,
      active: false,
    });
    await product('Visible', { categoryId: shown._id });
    await product('No category');
    await product('Inactive', { active: false });
    await product('In hidden category', { categoryId: hidden._id });
    expect((await names()).sort()).toEqual(['No category', 'Visible']);
    expect(await names({ category: 'hidden' })).toEqual([]);
    expect((await service.list('demo-shop', { category: 'hidden' })).total).toBe(0);
  });

  it('filters by category slug', async () => {
    const a = await categories.create({ unitId, name: 'Vitamins', slug: 'vitamins', order: 0 });
    const b = await categories.create({ unitId, name: 'Pain', slug: 'pain', order: 1 });
    await product('Vit C', { categoryId: a._id });
    await product('Ibuprofen', { categoryId: b._id });
    expect(await names({ category: 'vitamins' })).toEqual(['Vit C']);
    expect(await names({ category: 'nope' })).toEqual([]);
  });

  it('does not show another shop products', async () => {
    await product('Mine');
    await products.create({
      unitId: new Types.ObjectId(),
      name: 'Theirs',
      form: 'tablet',
      mrpPaise: 100,
      pricePaise: 90,
      stock: 1,
    });
    expect(await names()).toEqual(['Mine']);
  });

  it('searches name, brand and generic, taking regex characters literally', async () => {
    await product('Crocin 650', { brand: 'GSK', generic: 'Paracetamol' });
    await product('Dolo (650)', { brand: 'Micro' });
    await product('Plain');
    expect(await names({ q: 'croc' })).toEqual(['Crocin 650']);
    expect(await names({ q: 'gsk' })).toEqual(['Crocin 650']);
    expect(await names({ q: 'paracet' })).toEqual(['Crocin 650']);
    expect(await names({ q: '(650)' })).toEqual(['Dolo (650)']);
    expect(await names({ q: '.*' })).toEqual([]);
  });

  it('inStock leaves out sold-out products; without it they are shown as out', async () => {
    await product('Have', { stock: 10 });
    await product('Gone', { stock: 0 });
    expect(await names({ inStock: 'true' })).toEqual(['Have']);
    const all = await service.list('demo-shop', {});
    expect(all.items.find((p) => p.name === 'Gone')).toMatchObject({
      stockStatus: 'out',
      maxQuantity: 0,
      canAddToCart: false,
    });
  });

  it('pages with an opaque cursor, no repeats or gaps', async () => {
    for (const n of ['A', 'B', 'C', 'D', 'E']) await product(`Item ${n}`);
    const p1 = await service.list('demo-shop', { limit: '2' });
    expect(p1.items.map((p) => p.name)).toEqual(['Item A', 'Item B']);
    expect(p1.total).toBe(5);
    const p2 = await service.list('demo-shop', { limit: '2', cursor: p1.nextCursor });
    expect(p2.items.map((p) => p.name)).toEqual(['Item C', 'Item D']);
    const p3 = await service.list('demo-shop', { limit: '2', cursor: p2.nextCursor });
    expect(p3.items.map((p) => p.name)).toEqual(['Item E']);
    expect(p3.nextCursor).toBeNull();
    await expect(service.list('demo-shop', { cursor: 'junk' })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED' },
    });
  });

  it('unknown query keys (sort, price) are 400', async () => {
    for (const bad of [{ sort: 'price' }, { commission: '1' }]) {
      await expect(service.list('demo-shop', bad)).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
    }
  });

  it('an unlisted, unknown or malformed shop is 404', async () => {
    await shops.updateOne({ slug: 'demo-shop' }, { isListed: false });
    await expect(service.list('demo-shop', {})).rejects.toMatchObject({ status: 404 });
    await expect(service.list('nobody', {})).rejects.toMatchObject({ status: 404 });
    await expect(service.list('Bad Slug!', {})).rejects.toMatchObject({ status: 404 });
  });

  describe('stock is never exposed exactly', () => {
    it('maps to a status and a capped quantity', async () => {
      await product('Plenty', { stock: 500 });
      await product('Few', { stock: 3 });
      await product('Edge', { stock: 5 });
      const by = Object.fromEntries(
        (await service.list('demo-shop', {})).items.map((p) => [p.name, p]),
      );
      expect(by['Plenty']).toMatchObject({ stockStatus: 'in_stock', maxQuantity: 20 });
      expect(by['Few']).toMatchObject({ stockStatus: 'low', maxQuantity: 3 });
      expect(by['Edge']).toMatchObject({ stockStatus: 'low', maxQuantity: 5 });
      expect(stockStatusOf(0, 5)).toBe('out');
      expect(stockStatusOf(6, 5)).toBe('in_stock');
    });
  });

  it('flags prescription products: shown, but cannot be added', async () => {
    await product('Rx drug', { prescriptionRequired: true });
    await product('OTC');
    const by = Object.fromEntries(
      (await service.list('demo-shop', {})).items.map((p) => [p.name, p]),
    );
    expect(by['Rx drug']).toMatchObject({ prescriptionRequired: true, canAddToCart: false });
    expect(by['OTC']).toMatchObject({ prescriptionRequired: false, canAddToCart: true });
  });

  it('discount comes from the shared rule (whole percent, 0 at MRP)', async () => {
    await product('Off', { mrpPaise: 3000, pricePaise: 2800 });
    await product('Full', { mrpPaise: 3000, pricePaise: 3000 });
    const by = Object.fromEntries(
      (await service.list('demo-shop', {})).items.map((p) => [p.name, p.discountPercent]),
    );
    expect(by).toEqual({ Off: 7, Full: 0 });
  });

  it('exposes exactly the contract keys and no internal field', async () => {
    const cat = await categories.create({ unitId, name: 'Pain', slug: 'pain', order: 0 });
    const p = await product('Keys', {
      categoryId: cat._id,
      brand: 'B',
      images: ['https://x/1.jpg', 'https://x/2.jpg'],
      description: 'About',
      batches: [{ batchNo: 'B1', expiry: '2027-01-01', qty: 5 }],
    });
    const card = (await service.list('demo-shop', {})).items[0];
    expect(Object.keys(card ?? {}).sort()).toEqual(
      [
        'brand',
        'canAddToCart',
        'discountPercent',
        'form',
        'generic',
        'id',
        'imageUrl',
        'maxQuantity',
        'mrpPaise',
        'name',
        'packSize',
        'prescriptionRequired',
        'pricePaise',
        'shopSlug',
        'stockStatus',
        'strength',
      ].sort(),
    );
    const detail = await service.one(p._id.toHexString(), NOW);
    expect(Object.keys(detail).sort()).toEqual(
      [
        ...Object.keys(card ?? {}),
        'images',
        'description',
        'categoryName',
        'categorySlug',
        'gstPercent',
        'shop',
      ].sort(),
    );
    expect(Object.keys(detail.shop).sort()).toEqual(
      ['deliveryEnabled', 'name', 'open', 'pickupEnabled', 'slug'].sort(),
    );
    for (const out of [card, detail]) {
      const json = JSON.stringify(out);
      for (const key of [
        'unitId',
        'isDemo',
        'isListed',
        'commission',
        'stock"',
        'lowStockAt',
        'sku',
        'hsn',
        'batches',
        '_id',
        '__v',
        'active',
        'createdAt',
      ]) {
        expect(json).not.toContain(`"${key.replace('"', '')}"`);
      }
    }
  });

  describe('a product page', () => {
    it('has images, description, category, GST and its shop', async () => {
      const cat = await categories.create({
        unitId,
        name: 'Pain relief',
        slug: 'pain-relief',
        order: 0,
      });
      const p = await product('Detail', {
        categoryId: cat._id,
        images: ['https://x/1.jpg', 'https://x/2.jpg'],
        description: 'Takes the pain away',
        gstPercent: 5,
      });
      const d = await service.one(p._id.toHexString(), NOW);
      expect(d).toMatchObject({
        id: p._id.toHexString(),
        imageUrl: 'https://x/1.jpg',
        images: ['https://x/1.jpg', 'https://x/2.jpg'],
        description: 'Takes the pain away',
        categoryName: 'Pain relief',
        categorySlug: 'pain-relief',
        gstPercent: 5,
        shop: {
          slug: 'demo-shop',
          name: 'Demo Shop',
          open: true,
          deliveryEnabled: true,
          pickupEnabled: true,
        },
      });
    });

    it('shows the shop closed outside its hours', async () => {
      const p = await product('Late');
      const d = await service.one(p._id.toHexString(), new Date('2026-11-30T22:00:00+05:30'));
      expect(d.shop.open).toBe(false);
    });

    it('is 404 for a bad id, an unknown id, a hidden product, a hidden category or an unlisted shop', async () => {
      const hiddenCat = await categories.create({
        unitId,
        name: 'Hidden',
        slug: 'hidden',
        order: 0,
        active: false,
      });
      const ok = await product('Ok');
      const inactive = await product('Inactive', { active: false });
      const inHidden = await product('InHidden', { categoryId: hiddenCat._id });
      for (const id of ['nope', '123', 'z'.repeat(24), new Types.ObjectId().toHexString()]) {
        await expect(service.one(id, NOW)).rejects.toMatchObject({ status: 404 });
      }
      await expect(service.one(inactive._id.toHexString(), NOW)).rejects.toMatchObject({
        status: 404,
      });
      await expect(service.one(inHidden._id.toHexString(), NOW)).rejects.toMatchObject({
        status: 404,
      });
      await shops.updateOne({ slug: 'demo-shop' }, { isListed: false });
      await expect(service.one(ok._id.toHexString(), NOW)).rejects.toMatchObject({ status: 404 });
    });

    it('a Rx product has a page, flagged and not addable', async () => {
      const p = await product('Rx', { prescriptionRequired: true });
      expect(await service.one(p._id.toHexString(), NOW)).toMatchObject({
        prescriptionRequired: true,
        canAddToCart: false,
      });
    });
  });
});
