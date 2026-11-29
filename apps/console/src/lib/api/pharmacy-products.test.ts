import { ApiError } from '@doqto/api-client';
import {
  CreatePharmacyProductRequestSchema,
  PharmacyProductPageSchema,
  UpdatePharmacyProductRequestSchema,
} from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { createMockPharmacyProductsClient } from './pharmacy-products';
import {
  NO_FILTERS,
  checkImage,
  draftOf,
  emptyDraft,
  formatRupees,
  matchesFilters,
  paiseToRupees,
  problemsFromIssues,
  rupeesToPaise,
  stockBadge,
  toCreateRequest,
  toUpdateRequest,
  validateDraft,
  type ProductDraft,
} from './pharmacy-products-logic';

const good = (patch: Partial<ProductDraft> = {}): ProductDraft => ({
  ...emptyDraft(),
  name: 'Paracetamol 500 mg',
  mrp: '30',
  price: '27.50',
  stock: '10',
  ...patch,
});

describe('money', () => {
  it('turns rupees into integer paise without float drift', () => {
    expect(rupeesToPaise('27.50')).toBe(2750);
    expect(rupeesToPaise('0.29')).toBe(29);
    expect(rupeesToPaise('1,250')).toBe(125000);
    expect(rupeesToPaise('12.5')).toBe(1250);
  });
  it('refuses things that are not rupee amounts', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1e3', '.5'])
      expect(rupeesToPaise(bad)).toBeNull();
  });
  it('shows paise back as rupees', () => {
    expect(paiseToRupees(2750)).toBe('27.50');
    expect(paiseToRupees(3000)).toBe('30');
    expect(formatRupees(125050)).toBe('₹1,250.5');
  });
});

describe('product form check', () => {
  it('accepts a good draft', () => {
    expect(validateDraft(good(), true)).toEqual({});
  });
  it('needs a name of 2 or more characters', () => {
    expect(validateDraft(good({ name: ' a' }), true).name?.code).toBe('nameShort');
  });
  it('keeps the price at or below the MRP, and allows equal', () => {
    expect(validateDraft(good({ price: '31' }), true).price?.code).toBe('priceAboveMrp');
    expect(validateDraft(good({ price: '30' }), true)).toEqual({});
  });
  it('needs a real MRP and price above 0', () => {
    expect(validateDraft(good({ mrp: '' }), true).mrp?.code).toBe('mrpInvalid');
    expect(validateDraft(good({ price: '0' }), true).price?.code).toBe('priceInvalid');
  });
  it('checks GST slab, HSN, stock and the low-stock alert', () => {
    expect(validateDraft(good({ gstPercent: '7' }), true).gstPercent?.code).toBe('gstInvalid');
    expect(validateDraft(good({ hsn: '12' }), true).hsn?.code).toBe('hsnInvalid');
    expect(validateDraft(good({ hsn: '30049099' }), true)).toEqual({});
    expect(validateDraft(good({ stock: '-1' }), true).stock?.code).toBe('stockInvalid');
    expect(validateDraft(good({ stock: '2.5' }), true).stock?.code).toBe('stockInvalid');
    expect(validateDraft(good({ lowStockAt: 'x' }), true).lowStockAt?.code).toBe('lowStockInvalid');
  });
  it('does not check the stock count on an edit (it has its own screen)', () => {
    expect(validateDraft(good({ stock: 'junk' }), false)).toEqual({});
  });
  it('builds a request the shared schema accepts, with money in paise', () => {
    const body = toCreateRequest(good({ prescriptionRequired: true, brand: ' Calpol ' }));
    expect(CreatePharmacyProductRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      mrpPaise: 3000,
      pricePaise: 2750,
      brand: 'Calpol',
      prescriptionRequired: true,
      stock: 10,
    });
  });
  it('builds an edit that never sends stock or batches', () => {
    const body = toUpdateRequest(good());
    expect(UpdatePharmacyProductRequestSchema.safeParse(body).success).toBe(true);
    expect(body).not.toHaveProperty('stock');
    expect(body).not.toHaveProperty('batches');
    expect(body).not.toHaveProperty('sku');
  });
});

describe('server messages', () => {
  it('puts a restricted-drug message on the name field', () => {
    const found = problemsFromIssues([{ path: 'name', message: 'Cannot be listed' }]);
    expect(found.name).toEqual({ code: 'server', message: 'Cannot be listed' });
  });
  it('maps the price paths to the form fields and ignores unknown ones', () => {
    const found = problemsFromIssues([
      { path: 'pricePaise', message: 'Too high' },
      { path: 'whatever', message: 'x' },
    ]);
    expect(Object.keys(found)).toEqual(['price']);
  });
});

describe('list helpers', () => {
  const mock = createMockPharmacyProductsClient({ delayMs: 0 });
  const unit = 'a'.repeat(24);
  it('shows the stock badge: out at 0, low at or below the alert', async () => {
    expect(stockBadge({ stock: 0, lowStockAt: 5 })).toBe('out');
    expect(stockBadge({ stock: 5, lowStockAt: 5 })).toBe('low');
    expect(stockBadge({ stock: 6, lowStockAt: 5 })).toBeNull();
  });
  it('filters by text, category, status and stock', async () => {
    const page = await mock.list(unit, NO_FILTERS);
    const all = page.items;
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, q: 'calpol' }))).toHaveLength(1);
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, status: 'hidden' }))).toHaveLength(
      1,
    );
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, stock: 'out' }))).toHaveLength(1);
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, stock: 'low' })).length).toBe(2);
  });
  it('turns a saved product back into a draft', async () => {
    const first = (await mock.list(unit, NO_FILTERS)).items[0]!;
    expect(draftOf(first)).toMatchObject({ name: first.name, mrp: '30', price: '27' });
  });
});

describe('pictures', () => {
  it('allows JPEG, PNG and WebP up to 2 MB and 5 pictures', () => {
    expect(checkImage({ type: 'image/png', size: 1000 }, 0)).toBeNull();
    expect(checkImage({ type: 'image/gif', size: 1000 }, 0)).toBe('type');
    expect(checkImage({ type: 'image/png', size: 3 * 1024 * 1024 }, 0)).toBe('size');
    expect(checkImage({ type: 'image/png', size: 10 }, 5)).toBe('limit');
  });
});

describe('the mock client', () => {
  const unit = 'a'.repeat(24);
  it('returns pages the contract accepts, with a cursor', async () => {
    const client = createMockPharmacyProductsClient({ delayMs: 0, pageSize: 4 });
    const first = await client.list(unit, NO_FILTERS);
    expect(PharmacyProductPageSchema.safeParse(first).success).toBe(true);
    expect(first.items).toHaveLength(4);
    expect(first.total).toBe(10);
    const second = await client.list(unit, { ...NO_FILTERS, cursor: first.nextCursor });
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
  });
  it('creates and edits, and refuses a blocked drug name with VALIDATION_FAILED on the name', async () => {
    const client = createMockPharmacyProductsClient({ delayMs: 0 });
    const made = await client.create(unit, toCreateRequest(good({ name: 'Cetirizine 10 mg' })));
    expect(made.stock).toBe(10);
    const changed = await client.update(unit, made.id, { pricePaise: 2000 });
    expect(changed.pricePaise).toBe(2000);
    const blocked = client.create(unit, toCreateRequest(good({ name: 'Tramadol 50 mg' })));
    await expect(blocked).rejects.toBeInstanceOf(ApiError);
    await expect(blocked).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
