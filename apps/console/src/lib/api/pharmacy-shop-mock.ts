import {
  PutPharmacyShopRequestSchema,
  type PharmacyShop,
  type PutPharmacyShopRequest,
} from '@doqto/shared';

/**
 * An in-memory pharmacy shop that behaves like `/console/workspaces/:id/pharmacy/shop` (PH-13):
 * the same request check, the same shape back. It lives until the page is reloaded. Used while
 * the real route is not merged (see `pharmacy-shop.ts`).
 */
const OID = '0'.repeat(23);

const shops = new Map<string, PharmacyShop>();

function seed(): PharmacyShop {
  return {
    id: OID + '1',
    unitId: OID + '2',
    slug: 'demo-pharmacy',
    name: 'Demo Pharmacy',
    logoUrl: null,
    phone: '+919876543210',
    about: null,
    addressLine: '12 Market Road',
    area: 'Civil Lines',
    city: 'Lucknow',
    state: 'Uttar Pradesh',
    pincode: '226001',
    location: null,
    gstNumber: null,
    licence: { number: 'UP/LKO/20B/12345', documentUrl: null },
    hours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
    delivery: {
      enabled: true,
      area: { type: 'pincodes', pincodes: ['226001', '226002'] },
      feePaise: 3000,
      freeAbovePaise: 50000,
      minOrderPaise: 10000,
      etaMinutes: 60,
      cutoffTime: null,
    },
    pickupEnabled: true,
    codEnabled: true,
    isOpen: true,
    commissionPercent: 5,
    updatedAt: new Date().toISOString(),
  };
}

const later = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 150));

function current(unitId: string): PharmacyShop {
  let shop = shops.get(unitId);
  if (!shop) {
    shop = seed();
    shops.set(unitId, shop);
  }
  return shop;
}

export function mockGetShop(unitId: string): Promise<PharmacyShop> {
  return later(current(unitId));
}

export function mockPutShop(unitId: string, body: PutPharmacyShopRequest): Promise<PharmacyShop> {
  const request = PutPharmacyShopRequestSchema.parse(body);
  const next: PharmacyShop = {
    ...current(unitId),
    ...request,
    updatedAt: new Date().toISOString(),
  };
  shops.set(unitId, next);
  return later(next);
}

export function mockSetOpen(unitId: string, isOpen: boolean): Promise<PharmacyShop> {
  const next: PharmacyShop = { ...current(unitId), isOpen, updatedAt: new Date().toISOString() };
  shops.set(unitId, next);
  return later(next);
}
