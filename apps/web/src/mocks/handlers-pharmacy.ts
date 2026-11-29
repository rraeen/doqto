import {
  AddPharmacyCartItemRequestSchema,
  ENDPOINTS,
  PHARMACY_CART_LINE_QTY_MAX,
  PHARMACY_DEFAULT_CATEGORIES,
  PharmacyCartQuerySchema,
  PharmacyCartSchema,
  PharmacyProductCardPageSchema,
  PharmacyProductDetailSchema,
  PharmacyProductsQuerySchema,
  PharmacySearchQuerySchema,
  PharmacyShopPageListSchema,
  PharmacyShopPageSchema,
  PutPharmacyCartRequestSchema,
  UpdatePharmacyCartItemRequestSchema,
  computePharmacyBill,
  resolvePharmacyDeliveryFee,
  parseNear,
  pharmacyDiscountPercent,
  pharmacyGstIncludedPaise,
  type PharmacyCartBlocker,
  type PharmacyCart,
  type PharmacyCartConflictDetails,
  type PharmacyCartLine,
  type PharmacyCartLineIssue,
  type PharmacyProductCard,
  type PharmacyShopCard,
} from '@doqto/shared';
import { delay, http } from 'msw';
import type { z } from 'zod';
import * as db from './db';
import { mockAddressOf } from './handlers-addresses';
import { apiError, ok, parseBody, unauthenticated, url } from './respond';
import { env } from '@/lib/env';

/**
 * Mock pharmacy API (PH-34): three shops in Bareilly, a dozen products each, and a cart that
 * follows the contract rules (one shop, prescription items refused, stock limits, today's price,
 * the shared bill rules). With `PHARMACY_ENABLED` off every route answers 404, like the real API.
 */

// ---- Seed ----------------------------------------------------------------------------------

const hex = (n: number) => n.toString(16).padStart(24, '0');

interface ShopSeed {
  slug: string;
  name: string;
  area: string;
  pincode: string;
  /** `[lng, lat]` */
  location: [number, number];
  open: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  codEnabled: boolean;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number | null;
  minOrderPaise: number;
  etaMinutes: number;
  servedPincodes: string[];
  licence: string;
  phone: string;
}

const SHOPS: ShopSeed[] = [
  {
    slug: 'sharma-medical-store',
    name: 'Sharma Medical Store',
    area: 'Civil Lines',
    pincode: '243001',
    location: [79.4304, 28.367],
    open: true,
    deliveryEnabled: true,
    pickupEnabled: true,
    codEnabled: true,
    deliveryFeePaise: 3000,
    freeDeliveryAbovePaise: 40000,
    minOrderPaise: 15000,
    etaMinutes: 45,
    servedPincodes: ['243001', '243005'],
    licence: 'UP/BRL/20B/2018/1142',
    phone: '+919810000011',
  },
  {
    slug: 'city-care-pharmacy',
    name: 'City Care Pharmacy',
    area: 'Rampur Garden',
    pincode: '243001',
    location: [79.4127, 28.3592],
    open: true,
    deliveryEnabled: true,
    pickupEnabled: true,
    codEnabled: false,
    deliveryFeePaise: 2500,
    freeDeliveryAbovePaise: null,
    minOrderPaise: 0,
    etaMinutes: 30,
    servedPincodes: ['243001'],
    licence: 'UP/BRL/20B/2020/0873',
    phone: '+919810000012',
  },
  {
    slug: 'gupta-dawakhana',
    name: 'Gupta Dawakhana',
    area: 'Pilibhit Bypass',
    pincode: '243006',
    location: [79.4851, 28.3944],
    open: false,
    deliveryEnabled: false,
    pickupEnabled: true,
    codEnabled: true,
    deliveryFeePaise: 0,
    freeDeliveryAbovePaise: null,
    minOrderPaise: 0,
    etaMinutes: 60,
    servedPincodes: [],
    licence: 'UP/BRL/20B/2016/0459',
    phone: '+919810000013',
  },
];

interface ProductTemplate {
  name: string;
  brand: string | null;
  generic: string | null;
  strength: string | null;
  form: PharmacyProductCard['form'];
  packSize: string;
  category: number; // index in PHARMACY_DEFAULT_CATEGORIES
  mrp: number;
  rx?: boolean;
  /** Stock for the first shop; the others use an offset. */
  stock: number;
}

const TEMPLATES: ProductTemplate[] = [
  {
    name: 'Paracetamol 500 mg',
    brand: 'Calpol',
    generic: 'Paracetamol',
    strength: '500 mg',
    form: 'tablet',
    packSize: 'Strip of 15',
    category: 0,
    mrp: 3000,
    stock: 120,
  },
  {
    name: 'Ibuprofen 400 mg',
    brand: 'Brufen',
    generic: 'Ibuprofen',
    strength: '400 mg',
    form: 'tablet',
    packSize: 'Strip of 10',
    category: 0,
    mrp: 4200,
    stock: 3,
  },
  {
    name: 'Pain relief spray',
    brand: 'Volini',
    generic: 'Diclofenac',
    strength: null,
    form: 'other',
    packSize: 'Can 35 g',
    category: 0,
    mrp: 15500,
    stock: 24,
  },
  {
    name: 'Cough syrup',
    brand: 'Benadryl',
    generic: 'Diphenhydramine',
    strength: '100 ml',
    form: 'syrup',
    packSize: 'Bottle 100 ml',
    category: 1,
    mrp: 11000,
    stock: 30,
  },
  {
    name: 'Cetirizine 10 mg',
    brand: 'Cetzine',
    generic: 'Cetirizine',
    strength: '10 mg',
    form: 'tablet',
    packSize: 'Strip of 10',
    category: 1,
    mrp: 2800,
    stock: 60,
  },
  {
    name: 'Vitamin C 500 mg',
    brand: 'Limcee',
    generic: 'Ascorbic acid',
    strength: '500 mg',
    form: 'tablet',
    packSize: 'Strip of 15',
    category: 2,
    mrp: 2500,
    stock: 0,
  },
  {
    name: 'Multivitamin capsules',
    brand: 'Revital H',
    generic: null,
    strength: null,
    form: 'capsule',
    packSize: 'Bottle of 30',
    category: 2,
    mrp: 33000,
    stock: 18,
  },
  {
    name: 'Glucose test strips',
    brand: 'Accu-Chek',
    generic: null,
    strength: null,
    form: 'device',
    packSize: 'Box of 50',
    category: 3,
    mrp: 98000,
    stock: 12,
  },
  {
    name: 'Baby rash cream',
    brand: 'Sebamed',
    generic: 'Zinc oxide',
    strength: null,
    form: 'cream',
    packSize: 'Tube 50 g',
    category: 4,
    mrp: 32000,
    stock: 18,
  },
  {
    name: 'Digital thermometer',
    brand: 'Omron',
    generic: null,
    strength: null,
    form: 'device',
    packSize: '1 piece',
    category: 6,
    mrp: 35000,
    stock: 9,
  },
  {
    name: 'Ashwagandha tablets',
    brand: 'Himalaya',
    generic: 'Ashwagandha',
    strength: '250 mg',
    form: 'tablet',
    packSize: 'Bottle of 60',
    category: 7,
    mrp: 18000,
    stock: 25,
  },
  {
    name: 'Amoxicillin 500 mg',
    brand: 'Mox',
    generic: 'Amoxicillin',
    strength: '500 mg',
    form: 'capsule',
    packSize: 'Strip of 10',
    category: 0,
    mrp: 9000,
    rx: true,
    stock: 20,
  },
];

interface MockProduct extends ProductTemplate {
  id: string;
  shopSlug: string;
  pricePaise: number;
  stockNow: number;
  active: boolean;
}

function seedProducts(): MockProduct[] {
  return SHOPS.flatMap((shop, s) =>
    TEMPLATES.map((t, i) => ({
      ...t,
      id: hex(0x1000 + s * 0x100 + i + 1),
      shopSlug: shop.slug,
      // Each shop prices a little differently; never above the MRP.
      pricePaise: Math.round(t.mrp * (s === 0 ? 0.9 : s === 1 ? 0.92 : 1)),
      stockNow: t.stock === 0 ? 0 : t.stock + s * 2,
      active: true,
    })),
  );
}

interface CartState {
  shopSlug: string | null;
  items: { productId: string; qty: number }[];
  updatedAt: string | null;
}

const CARTS_KEY = 'doqto_mock_pharmacy_carts';

/** The mock carts survive a page reload, like a real cart on the server would. */
function loadCarts(): Map<string, CartState> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CARTS_KEY);
    return new Map(raw ? (JSON.parse(raw) as [string, CartState][]) : []);
  } catch {
    return new Map();
  }
}

function persistCarts() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CARTS_KEY, JSON.stringify([...carts]));
    }
  } catch {
    // Storage full or blocked: the cart still works until the page is reloaded.
  }
}

let products = seedProducts();
let carts = loadCarts();

/** Back to the seed: prices, stock and every cart. Tests call this between cases. */
export function resetPharmacyMock() {
  products = seedProducts();
  carts = new Map();
  persistCarts();
}

/** Lets a test change what the shop sells (price, stock, hidden). */
export function mockPharmacyProduct(id: string): MockProduct | undefined {
  return products.find((p) => p.id === id);
}

// ---- Shapes --------------------------------------------------------------------------------

const shopOf = (slug: string) => SHOPS.find((s) => s.slug === slug);

function distanceKm(from: { lat: number; lng: number }, to: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(to[1] - from.lat);
  const dLng = rad(to[0] - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(from.lat)) * Math.cos(rad(to[1])) * Math.sin(dLng / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(a)) * 10) / 10;
}

function tomorrowNineIst(): string {
  const d = new Date(Date.now() + 86_400_000);
  const day = new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return new Date(`${day}T09:00:00+05:30`).toISOString();
}

function shopCard(
  s: ShopSeed,
  ctx: { near?: { lat: number; lng: number }; pincode?: string },
): PharmacyShopCard {
  const distance = ctx.near ? distanceKm(ctx.near, s.location) : null;
  const deliversToYou =
    ctx.pincode !== undefined
      ? s.deliveryEnabled && s.servedPincodes.includes(ctx.pincode)
      : distance !== null
        ? s.deliveryEnabled && distance <= 8
        : null;
  return {
    id: hex(0x100 + SHOPS.indexOf(s) + 1),
    slug: s.slug,
    name: s.name,
    logoUrl: null,
    area: s.area,
    city: 'Bareilly',
    open: s.open,
    closesAt: s.open ? '21:00' : null,
    opensAt: s.open ? null : tomorrowNineIst(),
    distanceKm: distance,
    deliveryEnabled: s.deliveryEnabled,
    pickupEnabled: s.pickupEnabled,
    deliveryFeePaise: s.deliveryFeePaise,
    freeDeliveryAbovePaise: s.freeDeliveryAbovePaise,
    minOrderPaise: s.minOrderPaise,
    etaMinutes: s.etaMinutes,
    deliversToYou,
  };
}

const visible = (p: MockProduct) => p.active;
const stockStatus = (p: MockProduct) =>
  p.stockNow === 0 ? 'out' : p.stockNow <= 5 ? 'low' : 'in_stock';
const maxQty = (p: MockProduct) => Math.min(p.stockNow, PHARMACY_CART_LINE_QTY_MAX);

function productCard(p: MockProduct): PharmacyProductCard {
  return {
    id: p.id,
    shopSlug: p.shopSlug,
    name: p.name,
    brand: p.brand,
    generic: p.generic,
    strength: p.strength,
    form: p.form,
    packSize: p.packSize,
    imageUrl: null,
    mrpPaise: p.mrp,
    pricePaise: p.pricePaise,
    discountPercent: pharmacyDiscountPercent(p.mrp, p.pricePaise),
    stockStatus: stockStatus(p),
    maxQuantity: maxQty(p),
    prescriptionRequired: Boolean(p.rx),
    canAddToCart: !p.rx && p.stockNow > 0,
  };
}

const categoryOf = (p: MockProduct) => {
  const name = PHARMACY_DEFAULT_CATEGORIES[p.category]!;
  return { name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') };
};

const matchesText = (p: MockProduct, q: string) =>
  [p.name, p.brand, p.generic].filter(Boolean).join(' ').toLowerCase().includes(q.toLowerCase());

function pageOf<T>(all: T[], cursor: string | undefined, limit: number) {
  const start = cursor ? Number(cursor) || 0 : 0;
  const slice = all.slice(start, start + limit);
  const end = start + slice.length;
  return { items: slice, nextCursor: end < all.length ? String(end) : null };
}

// ---- Cart ----------------------------------------------------------------------------------

function cartOf(userId: string): CartState {
  let cart = carts.get(userId);
  if (!cart) {
    cart = { shopSlug: null, items: [], updatedAt: null };
    carts.set(userId, cart);
  }
  return cart;
}

function lineIssue(p: MockProduct | undefined, qty: number): PharmacyCartLineIssue | null {
  if (!p || !p.active) return 'unavailable';
  if (p.rx) return 'prescription_required';
  if (p.stockNow === 0) return 'out_of_stock';
  if (qty > Math.min(p.stockNow, PHARMACY_CART_LINE_QTY_MAX)) return 'not_enough_stock';
  return null;
}

/** PH-100: the mock platform slabs (the real ones are set by Doqto admin). 10 km is the farthest. */
export const MOCK_DELIVERY_SLABS = [
  { upToKm: 2, feePaise: 2000 },
  { upToKm: 5, feePaise: 3500 },
  { upToKm: 10, feePaise: 5000 },
];

/**
 * The mock distance from a shop to an address: the straight line when the address has a pin,
 * otherwise a guess from the PIN code (the shop's own PIN is 1.5 km, another PIN it serves 4 km,
 * any other PIN is unknown). The server does the real work.
 */
function mockDistanceKm(shop: ShopSeed, a: { pincode: string; location: unknown }): number | null {
  const c = (a.location as { coordinates?: [number, number] } | null)?.coordinates;
  if (c) {
    const rad = (d: number) => (d * Math.PI) / 180;
    const h =
      Math.sin(rad(shop.location[1] - c[1]) / 2) ** 2 +
      Math.cos(rad(c[1])) *
        Math.cos(rad(shop.location[1])) *
        Math.sin(rad(shop.location[0] - c[0]) / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 10) / 10;
  }
  if (a.pincode === shop.pincode) return 1.5;
  return shop.servedPincodes.includes(a.pincode) ? 4 : null;
}

/** The cart as the API reads it: today's prices and stock, the shared bill rules. */
function readCart(
  state: CartState,
  fulfilment: 'delivery' | 'pickup',
  address?: { pincode: string; location: unknown },
): PharmacyCart {
  persistCarts();
  const shop = state.shopSlug ? shopOf(state.shopSlug) : undefined;
  if (!shop || state.items.length === 0) {
    return {
      shop: null,
      lines: [],
      bill: computePharmacyBill(
        [],
        { deliveryFeePaise: 0, freeDeliveryAbovePaise: null, minOrderPaise: 0 },
        fulfilment,
      ),
      blockers: ['empty'],
      canCheckout: false,
      itemCount: 0,
      updatedAt: state.updatedAt,
    };
  }
  const lines: PharmacyCartLine[] = state.items.map(({ productId, qty }) => {
    const p = mockPharmacyProduct(productId);
    const issue = lineIssue(p, qty);
    return {
      productId,
      name: p?.name ?? 'Unavailable product',
      strength: p?.strength ?? null,
      packSize: p?.packSize ?? null,
      imageUrl: null,
      qty,
      mrpPaise: p?.mrp ?? 0,
      pricePaise: p?.pricePaise ?? 0,
      gstPercent: 12,
      linePaise: (p?.pricePaise ?? 0) * qty,
      gstIncludedPaise: pharmacyGstIncludedPaise((p?.pricePaise ?? 0) * qty, 12),
      availableQty: p && p.active && !p.rx ? maxQty(p) : 0,
      issue,
    };
  });
  // PH-100: the fee is the platform's, by distance. Without an address it is the first slab.
  let feePaise = MOCK_DELIVERY_SLABS[0]!.feePaise;
  let delivery: PharmacyCart['delivery'] = null;
  if (fulfilment === 'delivery' && address) {
    const km = mockDistanceKm(shop, address);
    const r = resolvePharmacyDeliveryFee(MOCK_DELIVERY_SLABS, km);
    delivery = { distanceKm: km, distanceKnown: r?.distanceKnown ?? true, deliverable: r !== null };
    if (r) feePaise = r.feePaise;
  }
  const bill = computePharmacyBill(
    lines.map((l) => ({
      mrpPaise: l.mrpPaise,
      pricePaise: l.pricePaise,
      gstPercent: l.gstPercent,
      qty: l.qty,
      issue: l.issue,
    })),
    shop,
    fulfilment,
    feePaise,
  );
  const blockers: PharmacyCartBlocker[] = [];
  if (lines.some((l) => l.issue)) blockers.push('unavailable_items');
  if (bill.amountToMinimumPaise > 0) blockers.push('below_minimum');
  if (!shop.open) blockers.push('shop_closed');
  if (fulfilment === 'delivery' && !shop.deliveryEnabled) blockers.push('delivery_off');
  if (delivery && !delivery.deliverable) blockers.push('outside_radius');
  return {
    shop: {
      slug: shop.slug,
      name: shop.name,
      open: shop.open,
      deliveryEnabled: shop.deliveryEnabled,
      pickupEnabled: shop.pickupEnabled,
      codEnabled: shop.codEnabled,
    },
    lines,
    bill,
    blockers,
    canCheckout: blockers.length === 0,
    itemCount: lines.reduce((n, l) => n + l.qty, 0),
    updatedAt: state.updatedAt,
    delivery,
  };
}

const conflict = (details: PharmacyCartConflictDetails) =>
  apiError(409, 'CONFLICT', 'The cart cannot be changed that way', details);

const notFound = (what: string) => apiError(404, 'NOT_FOUND', `${what} not found`);

/** Same answer the real API gives for a route that is switched off. */
const off = () => apiError(404, 'NOT_FOUND', 'Not found');

function queryOf<S extends z.ZodTypeAny>(request: Request, schema: S) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = schema.safeParse(params);
  if (parsed.success) return { data: parsed.data as z.infer<S> };
  const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  return { error: apiError(400, 'VALIDATION_FAILED', 'Validation failed', { issues }) };
}

function requireUser() {
  const user = db.sessionUser();
  return user ? { user, error: undefined } : { user: undefined, error: unauthenticated() };
}

/** Puts a product into a cart, or answers with the conflict. `null` means it went in. */
function addToCart(
  state: CartState,
  p: MockProduct,
  qty: number,
  replace: boolean,
): { status: 'ok' } | { status: 'conflict'; details: PharmacyCartConflictDetails } {
  const shop = shopOf(p.shopSlug)!;
  if (p.rx)
    return { status: 'conflict', details: { reason: 'prescription_required', productId: p.id } };
  if (!p.active || p.stockNow === 0) {
    return { status: 'conflict', details: { reason: 'unavailable', productId: p.id } };
  }
  const other = state.shopSlug !== null && state.shopSlug !== p.shopSlug && state.items.length > 0;
  if (other && !replace) {
    const current = shopOf(state.shopSlug!)!;
    return {
      status: 'conflict',
      details: {
        reason: 'different_shop',
        currentShop: { slug: current.slug, name: current.name },
        requestedShop: { slug: shop.slug, name: shop.name },
        currentItemCount: state.items.length,
        productId: p.id,
      },
    };
  }
  if (other) state.items = [];
  const existing = state.items.find((i) => i.productId === p.id);
  const wanted = (existing?.qty ?? 0) + qty;
  const cap = maxQty(p);
  if (wanted > cap) {
    return {
      status: 'conflict',
      details: {
        reason: 'not_enough_stock',
        availableQty: Math.max(0, cap - (existing?.qty ?? 0)),
        productId: p.id,
      },
    };
  }
  if (existing) existing.qty = wanted;
  else state.items.push({ productId: p.id, qty });
  state.shopSlug = p.shopSlug;
  state.updatedAt = new Date().toISOString();
  return { status: 'ok' };
}

// ---- Handlers ------------------------------------------------------------------------------

const P = ENDPOINTS;

export const handlersPharmacy = [
  http.get(url(P.pharmacies.list), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const q = queryOf(request, PharmacySearchQuerySchema);
    if (q.error) return q.error;
    await delay(200);
    const { city, near, radiusKm, pincode, q: text, openNow, cursor, limit } = q.data;
    const from = near ? parseNear(near) : null;
    let shops = SHOPS.filter(() => !city || 'bareilly'.includes(city.toLowerCase()));
    if (text) {
      shops = shops.filter(
        (s) =>
          s.name.toLowerCase().includes(text.toLowerCase()) ||
          products.some((p) => p.shopSlug === s.slug && visible(p) && matchesText(p, text)),
      );
    }
    if (openNow) shops = shops.filter((s) => s.open);
    let cards = shops.map((s) => shopCard(s, { near: from ?? undefined, pincode }));
    if (from) cards = cards.filter((c) => (c.distanceKm ?? 0) <= radiusKm);
    // Nearest first; nothing else decides the order (ADR 0008).
    cards.sort(
      (a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9) || a.name.localeCompare(b.name),
    );
    return ok(PharmacyShopPageListSchema, pageOf(cards, cursor, limit));
  }),

  http.get(url(P.pharmacies.one(':slug')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const shop = shopOf(String(params.slug));
    if (!shop) return notFound('Shop');
    await delay(150);
    const shopProducts = products.filter((p) => p.shopSlug === shop.slug && visible(p));
    const categories = PHARMACY_DEFAULT_CATEGORIES.map((name, i) => ({
      id: hex(0x2000 + i + 1),
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      productCount: shopProducts.filter((p) => p.category === i).length,
    })).filter((c) => c.productCount > 0);
    return ok(PharmacyShopPageSchema, {
      ...shopCard(shop, {}),
      about: 'Your neighbourhood pharmacy, serving families in Bareilly for over 20 years.',
      addressLine: `${shop.area}, Bareilly`,
      pincode: shop.pincode,
      phone: shop.phone,
      location: shop.location,
      hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
      codEnabled: shop.codEnabled,
      drugLicenceNumber: shop.licence,
      categories,
    });
  }),

  http.get(url(P.pharmacies.products(':slug')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const shop = shopOf(String(params.slug));
    if (!shop) return notFound('Shop');
    const q = queryOf(request, PharmacyProductsQuerySchema);
    if (q.error) return q.error;
    await delay(150);
    const { category, q: text, inStock, cursor, limit } = q.data;
    const list = products
      .filter((p) => p.shopSlug === shop.slug && visible(p))
      .filter((p) => !category || categoryOf(p).slug === category)
      .filter((p) => !text || matchesText(p, text))
      .filter((p) => !inStock || p.stockNow > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    return ok(PharmacyProductCardPageSchema, {
      ...pageOf(list.map(productCard), cursor, limit),
      total: list.length,
    });
  }),

  http.get(url(P.pharmacyProduct(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const p = mockPharmacyProduct(String(params.id));
    if (!p || !visible(p)) return notFound('Product');
    await delay(120);
    const shop = shopOf(p.shopSlug)!;
    const cat = categoryOf(p);
    return ok(PharmacyProductDetailSchema, {
      ...productCard(p),
      images: [],
      description: `${p.name}${p.packSize ? ', ' + p.packSize : ''}. Sold by ${shop.name}.`,
      categoryName: cat.name,
      categorySlug: cat.slug,
      gstPercent: 12,
      shop: {
        slug: shop.slug,
        name: shop.name,
        open: shop.open,
        deliveryEnabled: shop.deliveryEnabled,
        pickupEnabled: shop.pickupEnabled,
      },
    });
  }),

  // ---- Cart (signed-in patient) ----

  http.get(url(P.myPharmacyCart), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const q = queryOf(request, PharmacyCartQuerySchema);
    if (q.error) return q.error;
    await delay(120);
    const address = q.data.addressId ? mockAddressOf(auth.user.id, q.data.addressId) : undefined;
    if (q.data.addressId && !address) return apiError(404, 'NOT_FOUND', 'Address not found');
    return ok(PharmacyCartSchema, readCart(cartOf(auth.user.id), q.data.fulfilment, address));
  }),

  http.delete(url(P.myPharmacyCart), async () => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(120);
    carts.set(auth.user.id, { shopSlug: null, items: [], updatedAt: null });
    return ok(PharmacyCartSchema, readCart(cartOf(auth.user.id), 'delivery'));
  }),

  http.put(url(P.myPharmacyCart), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, PutPharmacyCartRequestSchema);
    if (body.error) return body.error;
    await delay(150);
    const shop = shopOf(body.data.shopSlug);
    if (!shop) return notFound('Shop');
    const wanted = body.data.items.map((i) => ({
      item: i,
      product: mockPharmacyProduct(i.productId),
    }));
    if (wanted.some((w) => !w.product)) return notFound('Product');
    if (wanted.some((w) => w.product!.shopSlug !== shop.slug)) {
      return apiError(400, 'VALIDATION_FAILED', 'Validation failed', {
        issues: [{ path: 'items', message: 'Every product must belong to the shop' }],
      });
    }
    const state = cartOf(auth.user.id);
    const other = state.shopSlug !== null && state.shopSlug !== shop.slug && state.items.length > 0;
    if (other && !body.data.replace) {
      const current = shopOf(state.shopSlug!)!;
      return conflict({
        reason: 'different_shop',
        currentShop: { slug: current.slug, name: current.name },
        requestedShop: { slug: shop.slug, name: shop.name },
        currentItemCount: state.items.length,
      });
    }
    // Build on a copy so a refused product leaves the old cart untouched.
    const next: CartState = { shopSlug: shop.slug, items: [], updatedAt: null };
    for (const { item, product } of wanted) {
      const result = addToCart(next, product!, item.qty, true);
      if (result.status === 'conflict') return conflict(result.details);
    }
    carts.set(auth.user.id, next);
    return ok(PharmacyCartSchema, readCart(next, 'delivery'));
  }),

  http.post(url(P.myPharmacyCartItems), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, AddPharmacyCartItemRequestSchema);
    if (body.error) return body.error;
    await delay(150);
    const product = mockPharmacyProduct(body.data.productId);
    if (!product || !visible(product)) return notFound('Product');
    const state = cartOf(auth.user.id);
    const result = addToCart(state, product, body.data.qty, body.data.replace);
    if (result.status === 'conflict') return conflict(result.details);
    return ok(PharmacyCartSchema, readCart(state, 'delivery'));
  }),

  http.patch(url(P.myPharmacyCartItem(':productId')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, UpdatePharmacyCartItemRequestSchema);
    if (body.error) return body.error;
    await delay(120);
    const state = cartOf(auth.user.id);
    const line = state.items.find((i) => i.productId === String(params.productId));
    if (!line) return notFound('Cart line');
    const product = mockPharmacyProduct(line.productId);
    if (!product || product.rx || !product.active) {
      return conflict({ reason: 'unavailable', productId: line.productId });
    }
    const cap = maxQty(product);
    if (body.data.qty > cap) {
      return conflict({ reason: 'not_enough_stock', availableQty: cap, productId: line.productId });
    }
    line.qty = body.data.qty;
    state.updatedAt = new Date().toISOString();
    return ok(PharmacyCartSchema, readCart(state, 'delivery'));
  }),

  http.delete(url(P.myPharmacyCartItem(':productId')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(120);
    const state = cartOf(auth.user.id);
    state.items = state.items.filter((i) => i.productId !== String(params.productId));
    if (state.items.length === 0) {
      state.shopSlug = null;
      state.updatedAt = null;
    } else state.updatedAt = new Date().toISOString();
    return ok(PharmacyCartSchema, readCart(state, 'delivery'));
  }),
];

// ---- For the mock orders (handlers-pharmacy-orders.ts) ---------------------------------------

/** The patient's cart as the API reads it now (today's prices and stock). */
export function mockReadCart(
  userId: string,
  fulfilment: 'delivery' | 'pickup' = 'delivery',
  addressId?: string,
) {
  const address = addressId ? mockAddressOf(userId, addressId) : undefined;
  return readCart(cartOf(userId), fulfilment, address);
}

/** Empties the patient's cart (an order was placed from it). */
export function mockClearCart(userId: string) {
  carts.set(userId, { shopSlug: null, items: [], updatedAt: null });
  persistCarts();
}

/** The shop behind a cart or an order. */
export function mockShopSeed(slug: string) {
  return shopOf(slug);
}
