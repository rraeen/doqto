import {
  HidePharmacyProductRequestSchema,
  SetPharmacyCommissionRequestSchema,
  SuspendPharmacyRequestSchema,
  type PharmacyCommissionHistory,
  type AdminPharmacyDetail,
  type AdminPharmacyList,
  type AdminPharmacyProduct,
  type AdminPharmacyProductPage,
  type UnitStatus,
} from '@doqto/shared';
import { ApiError } from '@doqto/api-client';

const PAGE = 8;
const oid = (n: number): string => n.toString(16).padStart(24, '0');

interface MockShop extends AdminPharmacyDetail {
  products: AdminPharmacyProduct[];
}

function products(unit: number, count: number): AdminPharmacyProduct[] {
  const names = ['Paracetamol 500', 'Cough syrup', 'Vitamin C', 'ORS powder', 'Glucometer', 'Balm'];
  return Array.from({ length: count }, (_, i) => ({
    id: oid(unit * 1000 + i + 1),
    name: `${names[i % names.length]!} ${i + 1}`,
    brand: null,
    generic: null,
    form: 'tablet' as const,
    mrpPaise: 5000 + i * 100,
    pricePaise: 4500 + i * 100,
    prescriptionRequired: i % 7 === 6,
    stockStatus: i % 5 === 4 ? ('out' as const) : ('in_stock' as const),
    visible: true,
    hidden: null,
  }));
}

function shop(
  unit: number,
  name: string,
  status: UnitStatus,
  over: Partial<AdminPharmacyDetail> = {},
): MockShop {
  const list = products(unit, 12);
  return {
    unitId: oid(unit),
    name,
    city: 'Lucknow',
    status,
    listed: status === 'verified',
    slug: status === 'verified' ? name.toLowerCase().replace(/\W+/g, '-') : null,
    licenceNumber: `UP/LKO/20B/${1000 + unit}`,
    productCount: list.length,
    hiddenCount: 0,
    addressLine: '12 Market Road, Civil Lines',
    pincode: '226001',
    state: 'Uttar Pradesh',
    gstNumber: '09ABCDE1234F1Z5',
    licenceDocumentUrl: null,
    pharmacistName: 'Anita Verma',
    pharmacistRegistrationNumber: `UPPC-${5000 + unit}`,
    licenceValidUntil: '2030-12-31',
    commissionPercent: 0,
    suspension: null,
    ...over,
    products: list,
  };
}

/**
 * An in-memory admin side of the pharmacies. It answers like `/platform/pharmacies` (PH-23):
 * the same shapes, the same reason check, a product hidden here stays hidden until restored. It
 * lives until the page is reloaded.
 */
export class MockPharmacyAdmin {
  private readonly shops: MockShop[] = [
    shop(1, 'Sharma Medical Store', 'verified'),
    shop(2, 'City Chemist', 'pending', { listed: false, licenceValidUntil: '2020-01-31' }),
    shop(3, 'Green Cross Pharmacy', 'changes_requested', {
      listed: false,
      licenceDocumentUrl: null,
    }),
  ];

  private find(unitId: string): MockShop {
    const s = this.shops.find((x) => x.unitId === unitId);
    if (!s) throw new ApiError(404, 'NOT_FOUND', 'Pharmacy not found', {});
    return s;
  }

  private summary(s: MockShop) {
    s.productCount = s.products.length;
    s.hiddenCount = s.products.filter((p) => p.hidden).length;
    const { products: _products, ...detail } = s;
    void _products;
    return detail;
  }

  async list(status: UnitStatus | 'all'): Promise<AdminPharmacyList> {
    const items = this.shops
      .filter((s) => status === 'all' || s.status === status)
      .map((s) => {
        const d = this.summary(s);
        return {
          unitId: d.unitId,
          name: d.name,
          city: d.city,
          status: d.status,
          listed: d.listed,
          slug: d.slug,
          licenceNumber: d.licenceNumber,
          productCount: d.productCount,
          hiddenCount: d.hiddenCount,
          suspended: d.suspension != null,
        };
      });
    return { items };
  }

  async get(unitId: string): Promise<AdminPharmacyDetail> {
    return this.summary(this.find(unitId));
  }

  async products(
    unitId: string,
    query: { q?: string; hidden?: boolean; cursor?: string | null },
  ): Promise<AdminPharmacyProductPage> {
    const s = this.find(unitId);
    const q = query.q?.trim().toLowerCase();
    const rows = s.products.filter(
      (p) => (!query.hidden || p.hidden) && (!q || p.name.toLowerCase().includes(q)),
    );
    const offset = query.cursor ? Number(query.cursor) : 0;
    const items = rows.slice(offset, offset + PAGE);
    return {
      items,
      nextCursor: offset + items.length < rows.length ? String(offset + items.length) : null,
      total: rows.length,
    };
  }

  async hide(unitId: string, productId: string, reason: string): Promise<AdminPharmacyProduct> {
    const parsed = HidePharmacyProductRequestSchema.safeParse({ reason });
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'reason', message: 'Write at least 5 characters' }],
      });
    }
    const p = this.product(unitId, productId);
    p.hidden = { reason: parsed.data.reason, at: new Date().toISOString(), byName: 'You' };
    p.visible = false;
    return { ...p };
  }

  async restore(unitId: string, productId: string): Promise<AdminPharmacyProduct> {
    const p = this.product(unitId, productId);
    p.hidden = null;
    p.visible = true;
    return { ...p };
  }

  private readonly history = new Map<string, PharmacyCommissionHistory['items']>();

  async commissionHistory(unitId: string): Promise<PharmacyCommissionHistory> {
    const s = this.find(unitId);
    return { percent: s.commissionPercent ?? 0, items: [...(this.history.get(unitId) ?? [])] };
  }

  async setCommission(
    unitId: string,
    percent: number,
    note?: string,
  ): Promise<PharmacyCommissionHistory> {
    const parsed = SetPharmacyCommissionRequestSchema.safeParse({
      percent,
      ...(note ? { note } : {}),
    });
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'percent', message: 'Use 0 to 100, at most 2 decimals' }],
      });
    }
    const s = this.find(unitId);
    const previous = s.commissionPercent ?? 0;
    if (previous !== percent) {
      s.commissionPercent = percent;
      const items = this.history.get(unitId) ?? [];
      this.history.set(unitId, [
        {
          id: oid(9000 + items.length + 1),
          percent,
          previousPercent: previous,
          at: new Date().toISOString(),
          changedByName: 'You',
          note: parsed.data.note ?? null,
        },
        ...items,
      ]);
    }
    return this.commissionHistory(unitId);
  }

  async suspend(unitId: string, reason: string): Promise<AdminPharmacyDetail> {
    const parsed = SuspendPharmacyRequestSchema.safeParse({ reason });
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'reason', message: 'Write at least 5 characters' }],
      });
    }
    const s = this.find(unitId);
    s.suspension = { at: new Date().toISOString(), reason: parsed.data.reason };
    s.listed = false;
    return this.summary(s);
  }

  async reinstate(unitId: string): Promise<AdminPharmacyDetail> {
    const s = this.find(unitId);
    s.suspension = null;
    s.listed = s.status === 'verified';
    return this.summary(s);
  }

  private product(unitId: string, productId: string): AdminPharmacyProduct {
    const p = this.find(unitId).products.find((x) => x.id === productId);
    if (!p) throw new ApiError(404, 'NOT_FOUND', 'Product not found', {});
    return p;
  }
}
