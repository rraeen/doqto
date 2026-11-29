import {
  AdjustPharmacyStockRequestSchema,
  CONTRACT_VERSION,
  CreatePharmacyCategoryRequestSchema,
  CreatePharmacyProductRequestSchema,
  ENDPOINTS,
  PharmacyDeliverySettingsSchema,
  PharmacyHoursSchema,
  PharmacyProductListQuerySchema,
  PutPharmacyShopRequestSchema,
  ReorderPharmacyCategoriesRequestSchema,
  UpdatePharmacyCategoryRequestSchema,
  UpdatePharmacyProductRequestSchema,
  applyPharmacyStockDelta,
  pharmacyStockFlags,
} from './index';

const id = 'a'.repeat(24);
const id2 = 'b'.repeat(24);

const delivery = {
  enabled: true,
  area: { type: 'pincodes', pincodes: ['110001', '110002'] },
  feePaise: 3000,
  freeAbovePaise: 50000,
  minOrderPaise: 10000,
  etaMinutes: 60,
  cutoffTime: '20:00',
};

const shop = {
  name: 'Sharma Medical',
  logoUrl: null,
  phone: '+919876543210',
  about: null,
  addressLine: '12 Main Road',
  area: 'Karol Bagh',
  city: 'Delhi',
  state: 'Delhi',
  pincode: '110005',
  location: { type: 'Point', coordinates: [77.19, 28.65] },
  gstNumber: '07ABCDE1234F1Z5',
  hours: [{ day: 1, start: '09:00', end: '21:00' }],
  delivery,
  pickupEnabled: true,
  codEnabled: false,
};

const product = { name: 'Paracetamol 500', form: 'tablet', mrpPaise: 3000, pricePaise: 2800 };

describe('pharmacy contract v1 (6.23.0)', () => {
  it('is version 6.23 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(2[3-9]|[3-9]\d)\./));

  describe('opening hours', () => {
    it('accepts separate sessions and touching ends', () => {
      const ok = [
        { day: 1, start: '09:00', end: '13:00' },
        { day: 1, start: '13:00', end: '21:00' },
        { day: 2, start: '10:00', end: '14:00' },
      ];
      expect(PharmacyHoursSchema.safeParse(ok).success).toBe(true);
    });
    it('rejects overlapping sessions on one day, but not on different days', () => {
      const bad = [
        { day: 1, start: '09:00', end: '13:00' },
        { day: 1, start: '12:00', end: '15:00' },
      ];
      expect(PharmacyHoursSchema.safeParse(bad).success).toBe(false);
      const fine = [bad[0], { day: 2, start: '12:00', end: '15:00' }];
      expect(PharmacyHoursSchema.safeParse(fine).success).toBe(true);
    });
    it('rejects end not after start and bad times', () => {
      expect(
        PharmacyHoursSchema.safeParse([{ day: 1, start: '10:00', end: '10:00' }]).success,
      ).toBe(false);
      expect(
        PharmacyHoursSchema.safeParse([{ day: 1, start: '10:00', end: '09:00' }]).success,
      ).toBe(false);
      expect(
        PharmacyHoursSchema.safeParse([{ day: 7, start: '10:00', end: '11:00' }]).success,
      ).toBe(false);
      expect(PharmacyHoursSchema.safeParse([{ day: 1, start: '9:00', end: '11:00' }]).success).toBe(
        false,
      );
    });
  });

  describe('delivery settings', () => {
    it('accepts pincodes and a radius', () => {
      expect(PharmacyDeliverySettingsSchema.safeParse(delivery).success).toBe(true);
      const radius = { ...delivery, area: { type: 'radius', radiusKm: 5 } };
      expect(PharmacyDeliverySettingsSchema.safeParse(radius).success).toBe(true);
    });
    it('needs a radius above 0 and within the maximum', () => {
      for (const radiusKm of [0, -1, 51]) {
        const bad = { ...delivery, area: { type: 'radius', radiusKm } };
        expect(PharmacyDeliverySettingsSchema.safeParse(bad).success).toBe(false);
      }
    });
    it('needs valid, unique pincodes (at least one)', () => {
      const withPins = (pincodes: string[]) => ({
        ...delivery,
        area: { type: 'pincodes', pincodes },
      });
      expect(PharmacyDeliverySettingsSchema.safeParse(withPins([])).success).toBe(false);
      expect(PharmacyDeliverySettingsSchema.safeParse(withPins(['01234'])).success).toBe(false);
      expect(PharmacyDeliverySettingsSchema.safeParse(withPins(['012345'])).success).toBe(false);
      expect(PharmacyDeliverySettingsSchema.safeParse(withPins(['110001', '110001'])).success).toBe(
        false,
      );
    });
    it('keeps money as integer paise', () => {
      expect(
        PharmacyDeliverySettingsSchema.safeParse({ ...delivery, feePaise: 30.5 }).success,
      ).toBe(false);
      expect(PharmacyDeliverySettingsSchema.safeParse({ ...delivery, feePaise: -1 }).success).toBe(
        false,
      );
      expect(
        PharmacyDeliverySettingsSchema.safeParse({
          ...delivery,
          freeAbovePaise: null,
          cutoffTime: null,
        }).success,
      ).toBe(true);
    });
  });

  describe('shop profile', () => {
    it('accepts a full profile and normalises the GST number', () => {
      const parsed = PutPharmacyShopRequestSchema.parse({ ...shop, gstNumber: '07abcde1234f1z5' });
      expect(parsed.gstNumber).toBe('07ABCDE1234F1Z5');
    });
    it('rejects a bad phone, pincode, GST number and unknown keys', () => {
      expect(PutPharmacyShopRequestSchema.safeParse({ ...shop, phone: '12345' }).success).toBe(
        false,
      );
      expect(PutPharmacyShopRequestSchema.safeParse({ ...shop, pincode: '1100' }).success).toBe(
        false,
      );
      expect(PutPharmacyShopRequestSchema.safeParse({ ...shop, gstNumber: 'ABC' }).success).toBe(
        false,
      );
      expect(PutPharmacyShopRequestSchema.safeParse({ ...shop, isOpen: true }).success).toBe(false);
    });
    it('needs a map pin for a radius area', () => {
      const radius = { ...shop, delivery: { ...delivery, area: { type: 'radius', radiusKm: 3 } } };
      expect(PutPharmacyShopRequestSchema.safeParse(radius).success).toBe(true);
      expect(PutPharmacyShopRequestSchema.safeParse({ ...radius, location: null }).success).toBe(
        false,
      );
    });
    it('needs delivery or pickup', () => {
      const neither = { ...shop, pickupEnabled: false, delivery: { ...delivery, enabled: false } };
      expect(PutPharmacyShopRequestSchema.safeParse(neither).success).toBe(false);
      expect(
        PutPharmacyShopRequestSchema.safeParse({ ...neither, pickupEnabled: true }).success,
      ).toBe(true);
    });
    it('rejects overlapping hours inside the profile', () => {
      const hours = [
        { day: 3, start: '09:00', end: '14:00' },
        { day: 3, start: '13:00', end: '18:00' },
      ];
      expect(PutPharmacyShopRequestSchema.safeParse({ ...shop, hours }).success).toBe(false);
    });
  });

  describe('categories', () => {
    it('needs a name of 2 to 60 characters', () => {
      expect(CreatePharmacyCategoryRequestSchema.safeParse({ name: ' Vitamins ' }).data?.name).toBe(
        'Vitamins',
      );
      expect(CreatePharmacyCategoryRequestSchema.safeParse({ name: 'V' }).success).toBe(false);
      expect(CreatePharmacyCategoryRequestSchema.safeParse({ name: 'x'.repeat(61) }).success).toBe(
        false,
      );
    });
    it('an update needs a name or active', () => {
      expect(UpdatePharmacyCategoryRequestSchema.safeParse({}).success).toBe(false);
      expect(UpdatePharmacyCategoryRequestSchema.safeParse({ active: false }).success).toBe(true);
    });
    it('reorder takes unique ids', () => {
      expect(ReorderPharmacyCategoriesRequestSchema.safeParse({ ids: [id, id2] }).success).toBe(
        true,
      );
      expect(ReorderPharmacyCategoriesRequestSchema.safeParse({ ids: [id, id] }).success).toBe(
        false,
      );
      expect(ReorderPharmacyCategoriesRequestSchema.safeParse({ ids: [] }).success).toBe(false);
    });
  });

  describe('products', () => {
    it('applies defaults', () => {
      expect(CreatePharmacyProductRequestSchema.parse(product)).toMatchObject({
        gstPercent: 12,
        prescriptionRequired: false,
        stock: 0,
        lowStockAt: 5,
        batches: [],
        active: true,
      });
    });
    it('price may equal the MRP but not exceed it', () => {
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, pricePaise: 3000 }).success,
      ).toBe(true);
      const r = CreatePharmacyProductRequestSchema.safeParse({ ...product, pricePaise: 3001 });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.path).toEqual(['pricePaise']);
    });
    it('money is whole paise and positive', () => {
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, mrpPaise: 30.5 }).success,
      ).toBe(false);
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, pricePaise: 0 }).success,
      ).toBe(false);
    });
    it('GST must be a real slab, HSN 4, 6 or 8 digits, form from the list', () => {
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, gstPercent: 7 }).success,
      ).toBe(false);
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, gstPercent: 5 }).success,
      ).toBe(true);
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, hsn: '3004' }).success,
      ).toBe(true);
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, hsn: '30045' }).success,
      ).toBe(false);
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, form: 'potion' }).success,
      ).toBe(false);
    });
    it('opening stock cannot be negative; images are not part of the create body', () => {
      expect(CreatePharmacyProductRequestSchema.safeParse({ ...product, stock: -1 }).success).toBe(
        false,
      );
      expect(CreatePharmacyProductRequestSchema.safeParse({ ...product, images: [] }).success).toBe(
        false,
      );
    });
    it('batches carry an IST expiry date', () => {
      const batches = [{ batchNo: 'B1', expiry: '2027-06-30', qty: 10 }];
      expect(CreatePharmacyProductRequestSchema.safeParse({ ...product, batches }).success).toBe(
        true,
      );
      const bad = [{ batchNo: 'B1', expiry: '30-06-2027', qty: 10 }];
      expect(
        CreatePharmacyProductRequestSchema.safeParse({ ...product, batches: bad }).success,
      ).toBe(false);
    });
    it('an update takes any field but not stock, and not an empty body', () => {
      expect(UpdatePharmacyProductRequestSchema.safeParse({}).success).toBe(false);
      expect(UpdatePharmacyProductRequestSchema.safeParse({ active: false }).success).toBe(true);
      expect(UpdatePharmacyProductRequestSchema.safeParse({ stock: 5 }).success).toBe(false);
      expect(UpdatePharmacyProductRequestSchema.safeParse({ categoryId: null }).success).toBe(true);
    });
    it('an update with both prices checks them; one alone is left to the server', () => {
      expect(
        UpdatePharmacyProductRequestSchema.safeParse({ mrpPaise: 1000, pricePaise: 2000 }).success,
      ).toBe(false);
      expect(
        UpdatePharmacyProductRequestSchema.safeParse({ mrpPaise: 2000, pricePaise: 1000 }).success,
      ).toBe(true);
      expect(UpdatePharmacyProductRequestSchema.safeParse({ pricePaise: 99999 }).success).toBe(
        true,
      );
    });
    it('the list query has defaults, caps the limit and rejects unknown filters', () => {
      expect(PharmacyProductListQuerySchema.parse({})).toMatchObject({
        limit: 20,
        status: 'all',
        stock: 'all',
      });
      expect(PharmacyProductListQuerySchema.parse({ limit: '10', stock: 'low' })).toMatchObject({
        limit: 10,
        stock: 'low',
      });
      expect(PharmacyProductListQuerySchema.safeParse({ limit: 500 }).success).toBe(false);
      expect(PharmacyProductListQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    });
  });

  describe('stock adjustment', () => {
    const adjust = (delta: number, reason: string) =>
      AdjustPharmacyStockRequestSchema.safeParse({ delta, reason });
    it('received adds, damaged and expired remove, correction either', () => {
      expect(adjust(10, 'received').success).toBe(true);
      expect(adjust(-10, 'received').success).toBe(false);
      expect(adjust(-2, 'damaged').success).toBe(true);
      expect(adjust(2, 'damaged').success).toBe(false);
      expect(adjust(-2, 'expired').success).toBe(true);
      expect(adjust(2, 'expired').success).toBe(false);
      expect(adjust(3, 'correction').success).toBe(true);
      expect(adjust(-3, 'correction').success).toBe(true);
    });
    it('delta is a non-zero whole number within the limit', () => {
      expect(adjust(0, 'correction').success).toBe(false);
      expect(adjust(1.5, 'correction').success).toBe(false);
      expect(adjust(100_001, 'received').success).toBe(false);
      expect(adjust(-100_001, 'correction').success).toBe(false);
    });
    it('needs a known reason; system reasons cannot be sent by hand', () => {
      expect(adjust(1, 'gift').success).toBe(false);
      expect(adjust(-1, 'order_placed').success).toBe(false);
      expect(
        AdjustPharmacyStockRequestSchema.safeParse({
          delta: 1,
          reason: 'received',
          note: 'x'.repeat(201),
        }).success,
      ).toBe(false);
    });
    it('stock never goes below 0', () => {
      expect(applyPharmacyStockDelta(5, -5)).toBe(0);
      expect(applyPharmacyStockDelta(5, -6)).toBeNull();
      expect(applyPharmacyStockDelta(0, 7)).toBe(7);
    });
    it('flags out of stock at 0 and low stock at or below the threshold', () => {
      expect(pharmacyStockFlags(0, 5)).toEqual({ outOfStock: true, lowStock: false });
      expect(pharmacyStockFlags(5, 5)).toEqual({ outOfStock: false, lowStock: true });
      expect(pharmacyStockFlags(6, 5)).toEqual({ outOfStock: false, lowStock: false });
    });
  });

  it('endpoint paths sit under the workspace', () => {
    const e = ENDPOINTS.consolePharmacy;
    expect(e.shop(id)).toBe(`/console/workspaces/${id}/pharmacy/shop`);
    expect(e.productStock(id, id2)).toBe(
      `/console/workspaces/${id}/pharmacy/products/${id2}/stock`,
    );
    expect(e.productImage(id, id2, 2)).toBe(
      `/console/workspaces/${id}/pharmacy/products/${id2}/images/2`,
    );
    expect(e.categoriesOrder(id)).toBe(`/console/workspaces/${id}/pharmacy/categories/order`);
  });
});
