import {
  AddPharmacyCartItemRequestSchema,
  CONTRACT_VERSION,
  ENDPOINTS,
  PharmacyBillSchema,
  PharmacyCartConflictDetailsSchema,
  PharmacyCartQuerySchema,
  PharmacyCartSchema,
  PharmacyProductCardSchema,
  PharmacyProductDetailSchema,
  PharmacyProductsQuerySchema,
  PharmacySearchQuerySchema,
  PharmacyShopCardSchema,
  PharmacyShopPageSchema,
  PutPharmacyCartRequestSchema,
  UpdatePharmacyCartItemRequestSchema,
  computePharmacyBill,
  pharmacyDiscountPercent,
  pharmacyGstIncludedPaise,
  type PharmacyBillLineInput,
} from './index';

const id = 'a'.repeat(24);
const id2 = 'b'.repeat(24);

const card = {
  id,
  slug: 'sharma-medical-store-bareilly',
  name: 'Sharma Medical Store',
  logoUrl: null,
  area: null,
  city: 'Bareilly',
  open: true,
  closesAt: '21:00',
  opensAt: null,
  distanceKm: 1.2,
  deliveryEnabled: true,
  pickupEnabled: true,
  deliveryFeePaise: 3000,
  freeDeliveryAbovePaise: 50000,
  minOrderPaise: 10000,
  etaMinutes: 60,
  deliversToYou: true,
};

const product = {
  id,
  shopSlug: card.slug,
  name: 'Paracetamol 500',
  brand: 'Calpol',
  generic: 'Paracetamol',
  strength: '500 mg',
  form: 'tablet',
  packSize: 'Strip of 15',
  imageUrl: null,
  mrpPaise: 3000,
  pricePaise: 2800,
  discountPercent: 7,
  stockStatus: 'in_stock',
  maxQuantity: 20,
  prescriptionRequired: false,
  canAddToCart: true,
};

const FORBIDDEN_KEYS = /commission|payment|boost|sponsor|promot|rank|paid|settlement/i;
const keysOf = (shape: Record<string, unknown>) => Object.keys(shape);

describe('pharmacy contract v2 (6.24.0)', () => {
  it('is version 6.24 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(2[4-9]|[3-9]\d)\./));

  describe('ADR 0008: no money-for-ranking field in public shapes', () => {
    it('shop card, page, product and cart shapes have no commission, payment or boost key', () => {
      const shapes = [
        PharmacyShopCardSchema.shape,
        PharmacyShopPageSchema.shape,
        PharmacyProductCardSchema.shape,
        PharmacyProductDetailSchema.shape,
        PharmacyBillSchema.shape,
        PharmacyCartSchema.shape,
      ];
      for (const shape of shapes) {
        expect(keysOf(shape).filter((k) => FORBIDDEN_KEYS.test(k))).toEqual([]);
      }
    });
    it('the shop query has no sort and rejects one, and no payment filter', () => {
      expect(keysOf(PharmacySearchQuerySchema.shape)).not.toContain('sort');
      expect(PharmacySearchQuerySchema.safeParse({ sort: 'commission' }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ boost: 'true' }).success).toBe(false);
    });
    it('a shop card with a commission field is not a card', () => {
      expect(PharmacyShopCardSchema.parse({ ...card, commissionPercent: 10 })).not.toHaveProperty(
        'commissionPercent',
      );
    });
  });

  describe('shop search query', () => {
    it('has defaults and everything optional', () => {
      expect(PharmacySearchQuerySchema.parse({})).toMatchObject({ limit: 20, radiusKm: 15 });
    });
    it('parses near, radius, pincode, openNow and paging from strings', () => {
      const q = PharmacySearchQuerySchema.parse({
        city: 'Bareilly',
        near: '28.367,79.432',
        radiusKm: '5',
        pincode: '243001',
        q: 'sharma',
        openNow: 'true',
        limit: '10',
      });
      expect(q).toMatchObject({ radiusKm: 5, openNow: true, limit: 10, pincode: '243001' });
    });
    it('rejects bad near, pincode, radius and limit', () => {
      expect(PharmacySearchQuerySchema.safeParse({ near: '0,0' }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ near: 'x' }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ pincode: '0123' }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ radiusKm: 500 }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
      expect(PharmacySearchQuerySchema.safeParse({ openNow: 'false' }).success).toBe(false);
    });
  });

  describe('shop and product shapes', () => {
    it('accepts a shop card, with and without distance', () => {
      expect(PharmacyShopCardSchema.safeParse(card).success).toBe(true);
      expect(
        PharmacyShopCardSchema.safeParse({ ...card, distanceKm: null, deliversToYou: null })
          .success,
      ).toBe(true);
      expect(PharmacyShopCardSchema.safeParse({ ...card, deliveryFeePaise: 30.5 }).success).toBe(
        false,
      );
    });
    it('accepts a shop page', () => {
      const page = {
        ...card,
        about: null,
        addressLine: '12 Civil Lines',
        pincode: '243001',
        phone: null,
        location: [79.43, 28.36],
        hours: [{ day: 1, start: '09:00', end: '21:00' }],
        codEnabled: false,
        drugLicenceNumber: 'UP-DL-1',
        categories: [{ id, name: 'Vitamins', slug: 'vitamins', productCount: 5 }],
      };
      expect(PharmacyShopPageSchema.safeParse(page).success).toBe(true);
    });
    it('accepts a product card; prescription items cannot be added', () => {
      expect(PharmacyProductCardSchema.safeParse(product).success).toBe(true);
      expect(
        PharmacyProductCardSchema.safeParse({
          ...product,
          prescriptionRequired: true,
          canAddToCart: false,
        }).success,
      ).toBe(true);
      expect(
        PharmacyProductCardSchema.safeParse({ ...product, stockStatus: 'plenty' }).success,
      ).toBe(false);
      expect(PharmacyProductCardSchema.safeParse({ ...product, pricePaise: 1.5 }).success).toBe(
        false,
      );
    });
    it('accepts a product detail', () => {
      const detail = {
        ...product,
        images: ['https://x/y.jpg'],
        description: null,
        categoryName: 'Pain relief',
        categorySlug: 'pain-relief',
        gstPercent: 12,
        shop: {
          slug: card.slug,
          name: card.name,
          open: true,
          deliveryEnabled: true,
          pickupEnabled: true,
        },
      };
      expect(PharmacyProductDetailSchema.safeParse(detail).success).toBe(true);
      expect(PharmacyProductDetailSchema.safeParse({ ...detail, gstPercent: 7 }).success).toBe(
        false,
      );
    });
    it('product query: category slug, text, inStock, paging', () => {
      expect(PharmacyProductsQuerySchema.parse({})).toMatchObject({ limit: 20 });
      expect(
        PharmacyProductsQuerySchema.parse({ category: 'vitamins', q: 'vit', inStock: 'true' }),
      ).toMatchObject({ category: 'vitamins', inStock: true });
      expect(PharmacyProductsQuerySchema.safeParse({ q: 'v' }).success).toBe(false);
      expect(PharmacyProductsQuerySchema.safeParse({ inStock: 'false' }).success).toBe(false);
      expect(PharmacyProductsQuerySchema.safeParse({ sort: 'price' }).success).toBe(false);
    });
  });

  describe('cart requests', () => {
    it('add: defaults qty 1 and replace false; limits qty', () => {
      expect(AddPharmacyCartItemRequestSchema.parse({ productId: id })).toEqual({
        productId: id,
        qty: 1,
        replace: false,
      });
      expect(AddPharmacyCartItemRequestSchema.safeParse({ productId: id, qty: 0 }).success).toBe(
        false,
      );
      expect(AddPharmacyCartItemRequestSchema.safeParse({ productId: id, qty: 21 }).success).toBe(
        false,
      );
      expect(AddPharmacyCartItemRequestSchema.safeParse({ productId: id, qty: 1.5 }).success).toBe(
        false,
      );
      expect(AddPharmacyCartItemRequestSchema.safeParse({ productId: 'x' }).success).toBe(false);
      expect(AddPharmacyCartItemRequestSchema.safeParse({ productId: id, price: 1 }).success).toBe(
        false,
      );
    });
    it('update: qty 1 to the maximum (remove uses DELETE)', () => {
      expect(UpdatePharmacyCartItemRequestSchema.safeParse({ qty: 3 }).success).toBe(true);
      expect(UpdatePharmacyCartItemRequestSchema.safeParse({ qty: 0 }).success).toBe(false);
    });
    it('put: one shop, unique products, no client prices', () => {
      const ok = {
        shopSlug: card.slug,
        items: [
          { productId: id, qty: 2 },
          { productId: id2, qty: 1 },
        ],
      };
      expect(PutPharmacyCartRequestSchema.parse(ok).replace).toBe(false);
      expect(
        PutPharmacyCartRequestSchema.safeParse({
          ...ok,
          items: [
            { productId: id, qty: 2 },
            { productId: id, qty: 1 },
          ],
        }).success,
      ).toBe(false);
      expect(
        PutPharmacyCartRequestSchema.safeParse({
          ...ok,
          items: [{ productId: id, qty: 2, pricePaise: 1 }],
        }).success,
      ).toBe(false);
      expect(
        PutPharmacyCartRequestSchema.safeParse({ shopSlug: card.slug, items: [] }).success,
      ).toBe(true);
    });
    it('cart query defaults to delivery', () => {
      expect(PharmacyCartQuerySchema.parse({}).fulfilment).toBe('delivery');
      expect(PharmacyCartQuerySchema.safeParse({ fulfilment: 'drone' }).success).toBe(false);
    });
  });

  describe('cart conflict details', () => {
    it('describes a different-shop conflict the client can resolve', () => {
      const d = PharmacyCartConflictDetailsSchema.parse({
        reason: 'different_shop',
        currentShop: { slug: 'a', name: 'A' },
        requestedShop: { slug: 'b', name: 'B' },
        currentItemCount: 3,
      });
      expect(d.reason).toBe('different_shop');
    });
    it('describes a stock conflict and rejects unknown reasons', () => {
      expect(
        PharmacyCartConflictDetailsSchema.safeParse({
          reason: 'not_enough_stock',
          availableQty: 2,
          productId: id,
        }).success,
      ).toBe(true);
      expect(PharmacyCartConflictDetailsSchema.safeParse({ reason: 'nope' }).success).toBe(false);
    });
  });

  describe('bill', () => {
    const shop = { deliveryFeePaise: 3000, freeDeliveryAbovePaise: 50000, minOrderPaise: 10000 };
    const line = (over: Partial<PharmacyBillLineInput> = {}): PharmacyBillLineInput => ({
      mrpPaise: 3000,
      pricePaise: 2800,
      gstPercent: 12,
      qty: 1,
      issue: null,
      ...over,
    });

    it('GST included is inside the price, in whole paise', () => {
      expect(pharmacyGstIncludedPaise(11200, 12)).toBe(1200);
      expect(pharmacyGstIncludedPaise(1000, 0)).toBe(0);
      expect(Number.isInteger(pharmacyGstIncludedPaise(2799, 18))).toBe(true);
    });
    it('discount is a whole percent of the MRP, 0 when no discount', () => {
      expect(pharmacyDiscountPercent(3000, 2800)).toBe(7);
      expect(pharmacyDiscountPercent(3000, 3000)).toBe(0);
      expect(pharmacyDiscountPercent(0, 0)).toBe(0);
    });
    it('adds the delivery fee below the free-delivery amount, GST is not added on top', () => {
      const b = computePharmacyBill([line({ qty: 4 })], shop); // 11200
      expect(b).toMatchObject({
        itemsPaise: 11200,
        deliveryFeePaise: 3000,
        gstIncludedPaise: 1200,
        totalPaise: 14200,
        mrpTotalPaise: 12000,
        freeDeliveryApplied: false,
        amountToFreeDeliveryPaise: 38800,
        amountToMinimumPaise: 0,
      });
      expect(PharmacyBillSchema.safeParse(b).success).toBe(true);
    });
    it('delivery is free at or above the threshold', () => {
      const b = computePharmacyBill([line({ pricePaise: 25000, mrpPaise: 25000, qty: 2 })], shop);
      expect(b).toMatchObject({
        itemsPaise: 50000,
        deliveryFeePaise: 0,
        totalPaise: 50000,
        freeDeliveryApplied: true,
        amountToFreeDeliveryPaise: null,
      });
    });
    it('no free-delivery offer means no hint', () => {
      const b = computePharmacyBill([line()], { ...shop, freeDeliveryAbovePaise: null });
      expect(b.amountToFreeDeliveryPaise).toBeNull();
      expect(b.deliveryFeePaise).toBe(3000);
    });
    it('pickup has no fee', () => {
      const b = computePharmacyBill([line({ qty: 2 })], shop, 'pickup');
      expect(b).toMatchObject({
        deliveryFeePaise: 0,
        totalPaise: 5600,
        amountToFreeDeliveryPaise: null,
      });
    });
    it('lines with an issue are left out; an empty bill is all zero', () => {
      const b = computePharmacyBill([line({ issue: 'out_of_stock' })], shop);
      expect(b).toMatchObject({ itemsPaise: 0, deliveryFeePaise: 0, totalPaise: 0 });
      expect(b.amountToMinimumPaise).toBe(10000);
    });
    it('reports how much is missing to the minimum order', () => {
      const b = computePharmacyBill([line()], shop);
      expect(b.amountToMinimumPaise).toBe(7200);
    });
    it('everything is integer paise', () => {
      const b = computePharmacyBill([line({ pricePaise: 2799, qty: 3, gstPercent: 18 })], shop);
      for (const v of [b.itemsPaise, b.gstIncludedPaise, b.totalPaise, b.deliveryFeePaise]) {
        expect(Number.isInteger(v)).toBe(true);
      }
    });
  });

  it('an empty cart parses', () => {
    const cart = {
      shop: null,
      lines: [],
      bill: computePharmacyBill([], {
        deliveryFeePaise: 0,
        freeDeliveryAbovePaise: null,
        minOrderPaise: 0,
      }),
      blockers: ['empty'],
      canCheckout: false,
      itemCount: 0,
      updatedAt: null,
    };
    expect(PharmacyCartSchema.safeParse(cart).success).toBe(true);
  });

  it('endpoint paths', () => {
    expect(ENDPOINTS.pharmacies.list).toBe('/pharmacies');
    expect(ENDPOINTS.pharmacies.one('x')).toBe('/pharmacies/x');
    expect(ENDPOINTS.pharmacies.products('x')).toBe('/pharmacies/x/products');
    expect(ENDPOINTS.pharmacyProduct(id)).toBe(`/pharmacy-products/${id}`);
    expect(ENDPOINTS.myPharmacyCart).toBe('/me/pharmacy-cart');
    expect(ENDPOINTS.myPharmacyCartItems).toBe('/me/pharmacy-cart/items');
    expect(ENDPOINTS.myPharmacyCartItem(id)).toBe(`/me/pharmacy-cart/items/${id}`);
  });
});
