import {
  PHARMACY_DEFAULT_CATEGORIES,
  PharmacyProductSchema as ContractProduct,
} from '@doqto/shared';
import { MODELS } from '../database/models';
import { SEED_PRODUCTS } from './pharmacy-seed';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
  StockMovement,
  StockMovementSchema,
} from './pharmacy.schema';

type Key = Record<string, unknown>;
type Opts = Record<string, unknown>;

/** `[key, options]` pairs of a schema's indexes. */
const indexes = (s: { indexes(): [Key, Opts][] }) => s.indexes();
const find = (s: { indexes(): [Key, Opts][] }, key: Key) =>
  indexes(s).find(([k]) => JSON.stringify(k) === JSON.stringify(key));

describe('pharmacy schemas: indexes (plan section 7)', () => {
  it('pharmacyShops: slug unique, unitId unique, 2dsphere on location', () => {
    expect(find(PharmacyShopSchema, { slug: 1 })?.[1]).toMatchObject({ unique: true });
    expect(find(PharmacyShopSchema, { unitId: 1 })?.[1]).toMatchObject({ unique: true });
    expect(find(PharmacyShopSchema, { location: '2dsphere' })).toBeDefined();
  });

  it('pharmacyCategories: { unitId, slug } unique', () => {
    expect(find(PharmacyCategorySchema, { unitId: 1, slug: 1 })?.[1]).toMatchObject({
      unique: true,
    });
  });

  it('pharmacyProducts: { unitId, active }, { unitId, categoryId }, text on name/brand/generic', () => {
    expect(find(PharmacyProductSchema, { unitId: 1, active: 1 })).toBeDefined();
    expect(find(PharmacyProductSchema, { unitId: 1, categoryId: 1 })).toBeDefined();
    const text = indexes(PharmacyProductSchema).find(([k]) => Object.values(k).includes('text'));
    expect(Object.keys(text?.[0] ?? {}).sort()).toEqual(['brand', 'generic', 'name']);
  });

  it('pharmacyProducts: a SKU is unique inside one shop, and only when set', () => {
    const sku = find(PharmacyProductSchema, { unitId: 1, sku: 1 });
    expect(sku?.[1]).toMatchObject({ unique: true });
    expect(sku?.[1]).toHaveProperty('partialFilterExpression');
  });

  it('stockMovements: { productId, at } newest first', () => {
    expect(find(StockMovementSchema, { productId: 1, at: -1 })).toBeDefined();
  });

  it('uses the plan collection names and is registered in MODELS', () => {
    const names = MODELS.map((m) => m.name);
    for (const c of [PharmacyShop, PharmacyCategory, PharmacyProduct, StockMovement]) {
      expect(names).toContain(c.name);
    }
    expect(PharmacyShopSchema.get('collection')).toBe('pharmacyShops');
    expect(PharmacyCategorySchema.get('collection')).toBe('pharmacyCategories');
    expect(PharmacyProductSchema.get('collection')).toBe('pharmacyProducts');
    expect(StockMovementSchema.get('collection')).toBe('stockMovements');
  });
});

describe('pharmacy demo seed data', () => {
  it('has 40 products, 5 in each of the 8 default categories, with unique SKUs', () => {
    expect(SEED_PRODUCTS).toHaveLength(40);
    expect(PHARMACY_DEFAULT_CATEGORIES).toHaveLength(8);
    for (let c = 0; c < 8; c += 1) {
      expect(SEED_PRODUCTS.filter((p) => p.category === c)).toHaveLength(5);
    }
    expect(new Set(SEED_PRODUCTS.map((p) => p.sku)).size).toBe(40);
  });

  it('every price is whole paise and at most the MRP', () => {
    for (const p of SEED_PRODUCTS) {
      expect(Number.isInteger(p.mrpPaise) && Number.isInteger(p.pricePaise)).toBe(true);
      expect(p.pricePaise).toBeGreaterThan(0);
      expect(p.pricePaise).toBeLessThanOrEqual(p.mrpPaise);
      expect(p.stock).toBeGreaterThanOrEqual(0);
    }
  });

  it('is valid against the contract product shape (fields it fills)', () => {
    const shape = ContractProduct.shape;
    for (const key of ['name', 'form', 'mrpPaise', 'pricePaise', 'gstPercent']) {
      expect(shape).toHaveProperty(key);
    }
    for (const p of SEED_PRODUCTS) {
      expect(shape.form.safeParse(p.form).success).toBe(true);
      expect(shape.gstPercent.safeParse(p.gstPercent).success).toBe(true);
    }
  });
});
