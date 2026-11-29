import {
  AdminPharmacyDetailSchema,
  AdminPharmacyProductPageSchema,
  AdminPharmacyProductsQuerySchema,
  CONTRACT_VERSION,
  ENDPOINTS,
  HidePharmacyProductRequestSchema,
  PharmacyProductSchema,
} from './index';

const id = 'a'.repeat(24);
const at = '2026-11-26T10:00:00.000Z';

describe('pharmacy admin contract (6.26.0)', () => {
  it('is version 6.26 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(2[6-9]|[3-9]\d)\./));

  it('hiding needs a reason of 5 to 300 characters, trimmed, and nothing else', () => {
    expect(
      HidePharmacyProductRequestSchema.parse({ reason: '  Not allowed to sell  ' }).reason,
    ).toBe('Not allowed to sell');
    expect(HidePharmacyProductRequestSchema.safeParse({}).success).toBe(false);
    expect(HidePharmacyProductRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(HidePharmacyProductRequestSchema.safeParse({ reason: '     ' }).success).toBe(false);
    expect(HidePharmacyProductRequestSchema.safeParse({ reason: 'x'.repeat(301) }).success).toBe(
      false,
    );
    expect(
      HidePharmacyProductRequestSchema.safeParse({ reason: 'valid reason', extra: 1 }).success,
    ).toBe(false);
  });

  it('the product query pages, filters and rejects unknown keys', () => {
    expect(AdminPharmacyProductsQuerySchema.parse({})).toMatchObject({ limit: 20 });
    expect(AdminPharmacyProductsQuerySchema.parse({ hidden: 'true', q: 'x' })).toMatchObject({
      hidden: true,
    });
    expect(AdminPharmacyProductsQuerySchema.safeParse({ hidden: 'false' }).success).toBe(false);
    expect(AdminPharmacyProductsQuerySchema.safeParse({ sort: 'x' }).success).toBe(false);
  });

  it('a product row says whether it is visible and why it is hidden', () => {
    const row = {
      id,
      name: 'X',
      brand: null,
      generic: null,
      form: 'tablet',
      mrpPaise: 100,
      pricePaise: 90,
      prescriptionRequired: false,
      stockStatus: 'in_stock',
      visible: false,
      hidden: { reason: 'Not allowed', at, byName: 'Admin' },
    };
    expect(
      AdminPharmacyProductPageSchema.safeParse({ items: [row], nextCursor: null, total: 1 })
        .success,
    ).toBe(true);
    expect(
      AdminPharmacyProductPageSchema.safeParse({
        items: [{ ...row, hidden: null, visible: true }],
        nextCursor: null,
        total: 1,
      }).success,
    ).toBe(true);
  });

  it('the detail carries the licence and pharmacist checks', () => {
    const d = {
      unitId: id,
      name: 'Sharma Medical',
      city: 'Bareilly',
      status: 'verified',
      listed: true,
      slug: 'sharma',
      licenceNumber: 'UP-DL-1',
      productCount: 10,
      hiddenCount: 1,
      addressLine: '12 Civil Lines',
      pincode: '243001',
      state: null,
      gstNumber: null,
      licenceDocumentUrl: null,
      pharmacistName: 'A Sharma',
      pharmacistRegistrationNumber: 'PH-5',
      licenceValidUntil: '2030-12-31',
    };
    expect(AdminPharmacyDetailSchema.safeParse(d).success).toBe(true);
    expect(AdminPharmacyDetailSchema.safeParse({ ...d, status: 'weird' }).success).toBe(false);
  });

  it('a shop product may carry the admin takedown, and may not', () => {
    const shape = PharmacyProductSchema.shape.adminHidden;
    expect(shape.safeParse({ reason: 'r', at }).success).toBe(true);
    expect(shape.safeParse(null).success).toBe(true);
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse({ reason: 'r' }).success).toBe(false);
  });

  it('endpoint paths', () => {
    const p = ENDPOINTS.platform;
    expect(p.pharmacies).toBe('/platform/pharmacies');
    expect(p.pharmacy(id)).toBe(`/platform/pharmacies/${id}`);
    expect(p.pharmacyProducts(id)).toBe(`/platform/pharmacies/${id}/products`);
    expect(p.pharmacyProductHide(id, 'b'.repeat(24))).toBe(
      `/platform/pharmacies/${id}/products/${'b'.repeat(24)}/hide`,
    );
  });
});
