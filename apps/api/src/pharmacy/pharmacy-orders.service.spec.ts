import { CreatePharmacyOrderResponseSchema, type PharmacyBill } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { AppConfig } from '../config/app-config.service';
import type { PharmacyAddressesService } from './pharmacy-addresses.service';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyStockService } from './pharmacy-stock.service';

const unitId = new Types.ObjectId();
const userA = new Types.ObjectId().toHexString();
const userB = new Types.ObjectId().toHexString();
const KEY = 'checkout-key-0001';

interface Product {
  _id: Types.ObjectId;
  unitId: Types.ObjectId;
  name: string;
  brand?: string;
  strength?: string;
  packSize?: string;
  images: string[];
  mrpPaise: number;
  pricePaise: number;
  gstPercent: number;
  prescriptionRequired: boolean;
  stock: number;
  active: boolean;
  categoryId?: Types.ObjectId;
}

/** A read gives a copy, like a database does: a later change does not alter what was read. */
const copy = (o: Record<string, unknown> | undefined): Record<string, unknown> | null =>
  o ? { ...o, payment: { ...(o['payment'] as object) } } : null;

const q = <T>(v: T) => ({
  exec: () => Promise.resolve(v),
  lean: () => ({ exec: () => Promise.resolve(v) }),
  select: () => ({ exec: () => Promise.resolve(v) }),
});

const newProduct = (name: string, stock: number, extra: Partial<Product> = {}): Product => ({
  _id: new Types.ObjectId(),
  unitId,
  name,
  strength: '500 mg',
  packSize: 'Strip of 10',
  images: ['https://img/x.png'],
  mrpPaise: 5000,
  pricePaise: 4000,
  gstPercent: 12,
  prescriptionRequired: false,
  stock,
  active: true,
  ...extra,
});

function setDotted(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let node = target;
  for (const p of parts.slice(0, -1)) node = node[p] as Record<string, unknown>;
  node[parts[parts.length - 1]!] = value;
}

interface Options {
  stock?: number;
  shop?: Record<string, unknown>;
  gatewayFails?: boolean;
  /** These products refuse the atomic update (someone else bought them in between). */
  racedOut?: Types.ObjectId[];
  /** PH-100: the platform fee by distance (a stub). Without it the shop's own fee applies. */
  fee?: { feePaise: number; distanceKnown: boolean } | null;
}

function setup(opts: Options = {}) {
  const products: Product[] = [];
  const movements: Record<string, unknown>[] = [];
  const orders: Record<string, unknown>[] = [];
  const carts: {
    userId: Types.ObjectId;
    unitId: Types.ObjectId;
    items: { productId: Types.ObjectId; qty: number }[];
  }[] = [];
  const shop: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    unitId,
    slug: 'demo-shop',
    name: 'Demo Pharmacy',
    phone: '+919876543210',
    addressLine: '12 Market Road',
    city: 'Lucknow',
    isListed: true,
    isOpen: true,
    pickupEnabled: true,
    hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' })),
    delivery: {
      enabled: true,
      area: { type: 'pincodes', pincodes: ['226001'] },
      feePaise: 3000,
      freeAbovePaise: null,
      minOrderPaise: 0,
      etaMinutes: 30,
      cutoffTime: null,
    },
    ...opts.shop,
  };
  const productModel = {
    find: (f: { _id: { $in: Types.ObjectId[] } }) =>
      q(products.filter((p) => f._id.$in.some((id) => id.equals(p._id)))),
    findOne: (f: { _id: Types.ObjectId }) => q(products.find((p) => p._id.equals(f._id)) ?? null),
    findOneAndUpdate: (
      f: { _id: Types.ObjectId; stock: { $gte?: number; $lte?: number } },
      u: { $inc: { stock: number } },
    ) => {
      const p = products.find((x) => x._id.equals(f._id));
      if (!p || opts.racedOut?.some((id) => id.equals(p._id))) return q(null);
      const ok =
        (f.stock.$gte === undefined || p.stock >= f.stock.$gte) &&
        (f.stock.$lte === undefined || p.stock <= f.stock.$lte);
      if (!ok) return q(null);
      p.stock += u.$inc.stock;
      return q({ ...p });
    },
    updateOne: (_f: unknown, u: { $inc: { stock: number } }) => q(u),
  };
  const movementModel = {
    create: (d: Record<string, unknown>) => {
      movements.push(d);
      return Promise.resolve(d);
    },
  };
  const refundCalls: string[] = [];
  const stockService = new PharmacyStockService(
    productModel as never,
    movementModel as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const shopModel = { findOne: () => q(shop) };
  const categoryModel = { find: () => q([]) };
  const cartModel = {
    findOne: (f: { userId: Types.ObjectId }) =>
      q(carts.find((c) => c.userId.equals(f.userId)) ?? null),
    deleteOne: (f: { userId: Types.ObjectId }) => {
      const i = carts.findIndex((c) => c.userId.equals(f.userId));
      if (i >= 0) carts.splice(i, 1);
      return q({});
    },
  };
  const orderModel = {
    create: (d: Record<string, unknown>) => {
      const dup = orders.find(
        (o) =>
          o['number'] === d['number'] ||
          (o['idempotencyKey'] === d['idempotencyKey'] &&
            String(o['userId']) === String(d['userId'])),
      );
      if (dup) {
        const key =
          dup['number'] === d['number'] ? { number: 1 } : { userId: 1, idempotencyKey: 1 };
        return Promise.reject(Object.assign(new Error('dup'), { code: 11000, keyPattern: key }));
      }
      const doc = { ...d, createdAt: new Date(), updatedAt: new Date() };
      orders.push(doc);
      return Promise.resolve(doc);
    },
    findOne: (f: { userId: Types.ObjectId; idempotencyKey: string }) =>
      q(
        copy(
          orders.find(
            (o) =>
              String(o['userId']) === String(f.userId) && o['idempotencyKey'] === f.idempotencyKey,
          ),
        ),
      ),
    findById: (id: string) => q(copy(orders.find((o) => String(o['_id']) === id))),
    findOneAndUpdate: (
      f: { _id: Types.ObjectId; status: string },
      u: { $set: Record<string, unknown>; $push: { statusHistory: unknown } },
    ) => {
      const o = orders.find((x) => String(x['_id']) === String(f._id) && x['status'] === f.status);
      if (!o) return q(null);
      for (const [k, v] of Object.entries(u.$set)) setDotted(o, k, v);
      (o['statusHistory'] as unknown[]).push(u.$push.statusHistory);
      o['updatedAt'] = new Date();
      return q(copy(o));
    },
  };
  const provider = {
    createOrder: (r: { amountPaise: number; receipt: string }) =>
      opts.gatewayFails
        ? Promise.reject(new Error('gateway down'))
        : Promise.resolve({
            gateway: 'demo' as const,
            orderId: 'order_demo_' + r.receipt,
            amountPaise: r.amountPaise,
            currency: 'INR' as const,
            receipt: r.receipt,
            createdAt: new Date(),
          }),
  };
  const addresses = {
    ownedForOrder: (user: string, id: string) =>
      user === userA && id === addressId
        ? Promise.resolve({
            id,
            name: 'Asha Rao',
            phone: '+919876543210',
            line1: '12 Lake Road',
            line2: null,
            city: 'Lucknow',
            state: 'UP',
            pincode:
              opts.shop?.['addressPincode'] === undefined
                ? '226001'
                : String(opts.shop['addressPincode']),
            location: null,
          })
        : Promise.reject(AppException.notFound('Address not found')),
  } as unknown as PharmacyAddressesService;
  const config = {
    get: () => 'p'.repeat(16),
    isDemo: true,
  } as unknown as AppConfig;
  const integrations = { razorpay: {} } as never;
  const service = new PharmacyOrdersService(
    orderModel as never,
    cartModel as never,
    shopModel as never,
    productModel as never,
    categoryModel as never,
    provider as never,
    integrations,
    config,
    addresses,
    stockService,
    {
      refundWhole: (order: { number: string }) => {
        refundCalls.push(order.number);
        return Promise.resolve();
      },
    } as never,
    undefined,
    undefined,
    (opts.fee === undefined
      ? undefined
      : {
          quote: () =>
            Promise.resolve({
              distanceKm: 4.2,
              fee: opts.fee ? { ...opts.fee, slabIndex: 1 } : null,
            }),
        }) as never,
  );
  const cartFor = (user: string, lines: [Product, number][]) =>
    carts.push({
      userId: new Types.ObjectId(user),
      unitId,
      items: lines.map(([p, qty]) => ({ productId: p._id, qty })),
    });
  return {
    service,
    products,
    movements,
    orders,
    carts,
    shop,
    cartFor,
    stockOf: (p: Product) => p.stock,
    refundCalls,
  };
}

const addressId = new Types.ObjectId().toHexString();
const body = (extra: Record<string, unknown> = {}) => ({
  fulfilment: 'delivery',
  addressId,
  phone: '+919876543210',
  expectedTotalPaise: 11000,
  ...extra,
});

const reject = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: unknown) => e,
  )) as AppException;

describe('PharmacyOrdersService checkout (PH-43)', () => {
  it('creates the order from the cart: snapshots, payment_pending, gateway order, cart cleared, stock taken', async () => {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);

    const res = CreatePharmacyOrderResponseSchema.parse(
      await t.service.checkout(userA, body(), KEY),
    );
    expect(res.order).toMatchObject({
      status: 'payment_pending',
      fulfilment: 'delivery',
      deliveryOtp: null,
      canCancel: true,
      payment: { method: 'online', status: 'pending', refundedPaise: 0 },
    });
    expect(res.order.number).toMatch(/^PH-\d{8}-\d{4}$/);
    expect(res.order.bill).toMatchObject({
      itemsPaise: 8000,
      deliveryFeePaise: 3000,
      totalPaise: 11000,
    } satisfies Partial<PharmacyBill>);
    expect(res.order.items[0]).toMatchObject({
      name: 'Vitamin C',
      qty: 2,
      pricePaise: 4000,
      linePaise: 8000,
    });
    expect(res.order.address).toMatchObject({ pincode: '226001', line1: '12 Lake Road' });
    expect(res.order.shop).toMatchObject({ slug: 'demo-shop', name: 'Demo Pharmacy' });
    expect(res.payment).toMatchObject({ provider: 'demo', amount: 11000, currency: 'INR' });
    expect(res.order.statusHistory).toHaveLength(1);
    expect(t.carts).toHaveLength(0);
    expect(p.stock).toBe(8);
    expect(t.movements).toHaveLength(1);
    expect(t.movements[0]).toMatchObject({ delta: -2, reason: 'order_placed', stockAfter: 8 });
    // The OTP is stored as a hash and a sealed copy, never in the clear.
    const stored = t.orders[0]!;
    expect(JSON.stringify(stored)).not.toMatch(/"deliveryOtp"/);
    expect(String(stored['deliveryOtpHash'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns the same order for the same key and request, without taking stock again', async () => {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const first = await t.service.checkout(userA, body(), KEY);
    const second = await t.service.checkout(userA, body(), KEY);
    expect(second.order.id).toBe(first.order.id);
    expect(second.payment!.orderId).toBe(first.payment!.orderId);
    expect(p.stock).toBe(8);
    expect(t.orders).toHaveLength(1);
    // The same key with another request is refused.
    const other = await reject(t.service.checkout(userA, body({ note: 'Ring twice' }), KEY));
    expect(other).toMatchObject({ status: 409, code: 'CONFLICT' });
  });

  it('keeps another patient out: their key, cart and address are their own', async () => {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 1]]);
    // Another patient with the same key has their own (empty) cart.
    expect(await reject(t.service.checkout(userB, body(), KEY))).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    // Another patient cannot use A's address.
    t.cartFor(userB, [[p, 1]]);
    expect(await reject(t.service.checkout(userB, body(), 'other-key-0001'))).toMatchObject({
      status: 404,
    });
    expect(p.stock).toBe(10);
  });

  it('refuses a missing or malformed key, cod, an empty cart, and extra or missing fields', async () => {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    for (const key of [undefined, '', 'short', 'has spaces in the key']) {
      expect(await reject(t.service.checkout(userA, body(), key))).toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
    t.cartFor(userA, [[p, 1]]);
    expect(
      await reject(t.service.checkout(userA, body({ paymentMethod: 'cod' }), KEY)),
    ).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    expect(await reject(t.service.checkout(userA, body({ totalPaise: 1 }), KEY))).toMatchObject({
      status: 400,
    });
    expect(
      await reject(t.service.checkout(userA, body({ addressId: undefined }), KEY)),
    ).toMatchObject({ status: 400 });
    expect(await reject(t.service.checkout(userB, body(), KEY))).toMatchObject({ status: 400 });
    expect(p.stock).toBe(10);
  });

  it('never sells a prescription-only or removed product (VALIDATION_FAILED, nothing taken)', async () => {
    const t = setup();
    const rx = newProduct('Rx item', 10, { prescriptionRequired: true });
    const gone = newProduct('Hidden item', 10, { active: false });
    t.products.push(rx, gone);
    t.cartFor(userA, [
      [rx, 1],
      [gone, 1],
    ]);
    const e = await reject(t.service.checkout(userA, body(), KEY));
    expect(e).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect((e.details?.['issues'] as unknown[]).length).toBe(2);
    expect(rx.stock + gone.stock).toBe(20);
  });

  it('answers SHOP_CLOSED, NOT_SERVICEABLE, BELOW_MINIMUM and OUT_OF_STOCK with their details', async () => {
    const closed = setup({ shop: { isOpen: false } });
    const p1 = newProduct('A', 10);
    closed.products.push(p1);
    closed.cartFor(userA, [[p1, 2]]);
    expect(await reject(closed.service.checkout(userA, body(), KEY))).toMatchObject({
      status: 409,
      code: 'SHOP_CLOSED',
    });

    const far = setup({ shop: { addressPincode: '999999' } });
    const p2 = newProduct('A', 10);
    far.products.push(p2);
    far.cartFor(userA, [[p2, 2]]);
    expect(await reject(far.service.checkout(userA, body(), KEY))).toMatchObject({
      status: 409,
      code: 'NOT_SERVICEABLE',
      details: { reason: 'pincode_not_served' },
    });

    const off = setup({
      shop: {
        delivery: {
          enabled: false,
          area: { type: 'pincodes', pincodes: ['226001'] },
          feePaise: 0,
          freeAbovePaise: null,
          minOrderPaise: 0,
          etaMinutes: 30,
          cutoffTime: null,
        },
      },
    });
    const p3 = newProduct('A', 10);
    off.products.push(p3);
    off.cartFor(userA, [[p3, 2]]);
    expect(await reject(off.service.checkout(userA, body(), KEY))).toMatchObject({
      code: 'NOT_SERVICEABLE',
      details: { reason: 'delivery_off' },
    });

    const noPickup = setup({ shop: { pickupEnabled: false } });
    const p4 = newProduct('A', 10);
    noPickup.products.push(p4);
    noPickup.cartFor(userA, [[p4, 2]]);
    expect(
      await reject(
        noPickup.service.checkout(
          userA,
          body({ fulfilment: 'pickup', addressId: undefined, expectedTotalPaise: 8000 }),
          KEY,
        ),
      ),
    ).toMatchObject({ code: 'NOT_SERVICEABLE', details: { reason: 'pickup_off' } });

    const radius = setup({
      shop: {
        delivery: {
          enabled: true,
          area: { type: 'radius', radiusKm: 5 },
          feePaise: 3000,
          freeAbovePaise: null,
          minOrderPaise: 0,
          etaMinutes: 30,
          cutoffTime: null,
        },
      },
    });
    const p5 = newProduct('A', 10);
    radius.products.push(p5);
    radius.cartFor(userA, [[p5, 2]]);
    expect(await reject(radius.service.checkout(userA, body(), KEY))).toMatchObject({
      code: 'NOT_SERVICEABLE',
      details: { reason: 'outside_radius' },
    });

    const min = setup({
      shop: {
        delivery: {
          enabled: true,
          area: { type: 'pincodes', pincodes: ['226001'] },
          feePaise: 3000,
          freeAbovePaise: null,
          minOrderPaise: 20000,
          etaMinutes: 30,
          cutoffTime: null,
        },
      },
    });
    const p6 = newProduct('A', 10);
    min.products.push(p6);
    min.cartFor(userA, [[p6, 2]]);
    expect(await reject(min.service.checkout(userA, body(), KEY))).toMatchObject({
      code: 'BELOW_MINIMUM',
      details: { minOrderPaise: 20000, amountToMinimumPaise: 12000 },
    });

    const low = setup();
    const p7 = newProduct('Scarce', 1);
    low.products.push(p7);
    low.cartFor(userA, [[p7, 3]]);
    const e = await reject(low.service.checkout(userA, body(), KEY));
    expect(e).toMatchObject({ status: 409, code: 'OUT_OF_STOCK' });
    expect(e.details?.['items']).toEqual([
      { productId: p7._id.toHexString(), name: 'Scarce', availableQty: 1 },
    ]);
    expect(p7.stock).toBe(1);
  });

  it('answers PRICE_CHANGED with the new total and bill, and charges and reserves nothing', async () => {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    p.pricePaise = 4500;
    const e = await reject(t.service.checkout(userA, body(), KEY));
    expect(e).toMatchObject({ status: 409, code: 'PRICE_CHANGED' });
    expect(e.details).toMatchObject({ expectedTotalPaise: 11000, newTotalPaise: 12000 });
    expect((e.details?.['bill'] as PharmacyBill).totalPaise).toBe(12000);
    expect(p.stock).toBe(10);
    expect(t.orders).toHaveLength(0);
    expect(t.carts).toHaveLength(1);
    // Asking again with the new total works.
    const ok = await t.service.checkout(userA, body({ expectedTotalPaise: 12000 }), KEY);
    expect(ok.order.bill.totalPaise).toBe(12000);
  });

  it('prices delivery by distance on the server: the client total is only compared (PH-100)', async () => {
    const t = setup({ fee: { feePaise: 5000, distanceKnown: true } });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    // The shop's own fee (3000) is gone: the stale total is refused with the real one.
    const e = await reject(t.service.checkout(userA, body(), KEY));
    expect(e).toMatchObject({ status: 409, code: 'PRICE_CHANGED' });
    expect(e.details).toMatchObject({ expectedTotalPaise: 11000, newTotalPaise: 13000 });
    const ok = await t.service.checkout(userA, body({ expectedTotalPaise: 13000 }), KEY);
    expect(ok.order.bill.deliveryFeePaise).toBe(5000);
  });

  it('places a pickup order with no address and no fee, online only (PH-102)', async () => {
    const t = setup({ fee: { feePaise: 5000, distanceKnown: true } });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const pickup = { fulfilment: 'pickup', addressId: undefined, expectedTotalPaise: 8000 };
    const cod = await reject(
      t.service.checkout(userA, body({ ...pickup, paymentMethod: 'cod' }), KEY),
    );
    expect(cod).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    const ok = await t.service.checkout(userA, body(pickup), KEY);
    expect(ok.order).toMatchObject({ fulfilment: 'pickup', address: null, pickupCode: null });
    expect(ok.order.bill.deliveryFeePaise).toBe(0);
    expect(ok.order.bill.totalPaise).toBe(8000);
  });

  it('waives the distance fee above the shop free-delivery amount (PH-100)', async () => {
    const t = setup({
      fee: { feePaise: 5000, distanceKnown: true },
      shop: {
        delivery: {
          enabled: true,
          area: { type: 'pincodes', pincodes: ['226001'] },
          feePaise: 3000,
          freeAbovePaise: 8000,
          minOrderPaise: 0,
          etaMinutes: 30,
          cutoffTime: null,
        },
      },
    });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const ok = await t.service.checkout(userA, body({ expectedTotalPaise: 8000 }), KEY);
    expect(ok.order.bill.deliveryFeePaise).toBe(0);
  });

  it('refuses an address beyond the last slab: NOT_SERVICEABLE outside_radius (PH-100)', async () => {
    const t = setup({ fee: null });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const e = await reject(t.service.checkout(userA, body(), KEY));
    expect(e).toMatchObject({ status: 409, code: 'NOT_SERVICEABLE' });
    expect(e.details).toMatchObject({ reason: 'outside_radius' });
    expect(t.orders).toHaveLength(0);
    expect(p.stock).toBe(10);
  });

  it('lets exactly one of two patients buy the last unit', async () => {
    const t = setup();
    const p = newProduct('Last one', 1);
    t.products.push(p);
    t.cartFor(userA, [[p, 1]]);
    t.cartFor(userB, [[p, 1]]);
    const ownAddress = (user: string) => (user === userB ? body({ addressId }) : body());
    const results = await Promise.allSettled([
      t.service.checkout(userA, ownAddress(userA), KEY, new Date()),
      // B uses their own address in real life; the fake only knows A's, so B takes pickup.
      t.service.checkout(
        userB,
        body({ fulfilment: 'pickup', addressId: undefined, expectedTotalPaise: 4000 }),
        'key-for-user-b-1',
      ),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: 'OUT_OF_STOCK' });
    expect(p.stock).toBe(0);
    expect(t.orders).toHaveLength(1);
    expect(t.movements.filter((m) => m['reason'] === 'order_placed')).toHaveLength(1);
  });

  it('gives back what it already took when a later line is lost to a race', async () => {
    const first = newProduct('First', 5);
    const second = newProduct('Second', 5);
    const t = setup({ racedOut: [second._id] });
    t.products.push(first, second);
    t.cartFor(userA, [
      [first, 2],
      [second, 1],
    ]);
    const e = await reject(t.service.checkout(userA, body({ expectedTotalPaise: 15000 }), KEY));
    expect(e).toMatchObject({ status: 409, code: 'OUT_OF_STOCK' });
    expect((e.details?.['items'] as { name: string }[])[0]?.name).toBe('Second');
    expect(first.stock).toBe(5);
    expect(second.stock).toBe(5);
    expect(t.orders).toHaveLength(0);
    expect(t.carts).toHaveLength(1);
    expect(t.movements.map((m) => m['reason'])).toEqual(['order_placed', 'order_cancelled']);
  });

  it('gives the stock back when the gateway order cannot be made', async () => {
    const t = setup({ gatewayFails: true });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    await expect(t.service.checkout(userA, body(), KEY)).rejects.toThrow('gateway down');
    expect(p.stock).toBe(10);
    expect(t.orders).toHaveLength(0);
    expect(t.carts).toHaveLength(1);
  });
});

describe('PharmacyOrdersService status changes (for PH-44 to PH-46, PH-50)', () => {
  async function placed() {
    const t = setup();
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const res = await t.service.checkout(userA, body(), KEY);
    const order = await t.service.byId(res.order.id);
    return { t, p, order };
  }

  it('markPaid moves payment_pending to placed once and ignores a repeat', async () => {
    const { t, order } = await placed();
    const paid = await t.service.markPaid(order, { paymentId: 'pay_1' });
    expect(paid.status).toBe('placed');
    expect(paid.payment).toMatchObject({ status: 'paid', paymentId: 'pay_1' });
    expect(paid.statusHistory.map((h) => [h.status, h.actor])).toEqual([
      ['payment_pending', 'patient'],
      ['placed', 'system'],
    ]);
    const again = await t.service.markPaid(paid, { paymentId: 'pay_1' });
    expect(again.statusHistory).toHaveLength(2);
  });

  it('release gives the stock back once, marks a paid order refund_pending, and never twice', async () => {
    const { t, p, order } = await placed();
    const paid = await t.service.markPaid(order, { paymentId: 'pay_1' });
    const rejected = await t.service.release(paid, 'rejected', 'shop', 'Out of stock today');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: 'Out of stock today',
      stockReleased: true,
    });
    expect(rejected.payment.status).toBe('refund_pending');
    expect(p.stock).toBe(10);
    expect(t.refundCalls).toEqual([rejected.number]);
    await expect(t.service.release(rejected, 'cancelled', 'patient')).rejects.toMatchObject({
      status: 409,
    });
    expect(p.stock).toBe(10);
    expect(t.refundCalls).toEqual([rejected.number]);
  });

  it('refuses a move the table does not allow, and a stale read', async () => {
    const { t, order } = await placed();
    await expect(t.service.moveTo(order, 'delivered', 'shop')).rejects.toMatchObject({
      status: 409,
    });
    await expect(t.service.moveTo(order, 'accepted', 'shop')).rejects.toMatchObject({
      status: 409,
    });
    const paid = await t.service.markPaid(order, { paymentId: 'pay_1' });
    // `order` is the old read of a changed order: the conditional update loses.
    await expect(t.service.release(order, 'expired', 'system')).rejects.toMatchObject({
      status: 409,
    });
    expect(paid.status).toBe('placed');
  });

  it('shows the delivery OTP to the patient only while out for delivery, and checks it', async () => {
    const { t, order } = await placed();
    expect(t.service.present(order).deliveryOtp).toBeNull();
    const out = Object.assign(order, { status: 'out_for_delivery' as const });
    const otp = t.service.present(out).deliveryOtp;
    expect(otp).toMatch(/^\d{6}$/);
    expect(t.service.verifyDeliveryOtp(order, otp!)).toBe(true);
    expect(t.service.verifyDeliveryOtp(order, otp === '000000' ? '111111' : '000000')).toBe(false);
  });
});

describe('PharmacyOrdersService cash on delivery checkout (PH-101)', () => {
  const cod = (extra: Record<string, unknown> = {}) => body({ paymentMethod: 'cod', ...extra });

  it('places a COD order straight into placed with no gateway order, and takes the stock', async () => {
    const t = setup({ shop: { codEnabled: true } });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);

    const res = CreatePharmacyOrderResponseSchema.parse(
      await t.service.checkout(userA, cod(), KEY),
    );
    expect(res.payment).toBeNull();
    expect(res.order).toMatchObject({
      status: 'placed',
      payment: { method: 'cod', status: 'pending', paidAt: null },
      cod: {
        amountDuePaise: 11000,
        cashStatus: 'pending',
        cashCollectedPaise: 0,
        collectedAt: null,
        depositedAt: null,
      },
    });
    expect(res.order.statusHistory.map((h) => h.status)).toEqual(['payment_pending', 'placed']);
    expect(JSON.stringify(res.order)).not.toMatch(/collectedBy|depositId|staff/i);
    expect(p.stock).toBe(8);
    // A replay is the same order and takes nothing more.
    const again = await t.service.checkout(userA, cod(), KEY);
    expect(again.order.id).toBe(res.order.id);
    expect(p.stock).toBe(8);
  });

  it('refuses COD for pickup, when the shop opted out, and above the limit', async () => {
    const t = setup({ shop: { codEnabled: true } });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const pickup = await reject(
      t.service.checkout(
        userA,
        {
          fulfilment: 'pickup',
          phone: '+919876543210',
          paymentMethod: 'cod',
          expectedTotalPaise: 8000,
        },
        KEY,
      ),
    );
    expect(pickup).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(JSON.stringify(pickup.details)).toMatch(/paid online|only for delivery/);

    const off = setup({ shop: { codEnabled: false } });
    const q = newProduct('Vitamin C', 10);
    off.products.push(q);
    off.cartFor(userA, [[q, 2]]);
    expect(await reject(off.service.checkout(userA, cod(), KEY))).toMatchObject({
      code: 'VALIDATION_FAILED',
    });

    const big = setup({ shop: { codEnabled: true } });
    const r = newProduct('Costly', 10, { pricePaise: 150000, mrpPaise: 160000 });
    big.products.push(r);
    big.cartFor(userA, [[r, 2]]);
    const over = await reject(
      big.service.checkout(userA, cod({ expectedTotalPaise: 303000 }), KEY),
    );
    expect(over).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(JSON.stringify(over.details)).toMatch(/up to Rs 2000/);
    expect(r.stock).toBe(10);
    expect(p.stock).toBe(10);
  });

  it('a COD order cancelled before delivery gives the stock back and starts no refund', async () => {
    const t = setup({ shop: { codEnabled: true } });
    const p = newProduct('Vitamin C', 10);
    t.products.push(p);
    t.cartFor(userA, [[p, 2]]);
    const res = await t.service.checkout(userA, cod(), KEY);
    const mine = await t.service.release(
      await t.service.byId(res.order.id),
      'cancelled',
      'patient',
      'changed my mind',
    );
    expect(mine).toMatchObject({
      status: 'cancelled',
      payment: { method: 'cod', status: 'pending' },
    });
    expect(p.stock).toBe(10);
  });
});
