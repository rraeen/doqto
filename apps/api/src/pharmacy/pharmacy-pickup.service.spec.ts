import {
  PHARMACY_PICKUP_CODE_ATTEMPTS,
  PHARMACY_PICKUP_WINDOW_HOURS,
  PharmacyOrderSchema as OrderShape,
  PharmacyShopOrderSchema,
} from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { hashSecret } from '../integrations';
import { ParamSealer } from '../notifications/seal';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { PharmacyLedgerEntry, PharmacyLedgerSchema } from './pharmacy-ledger.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder, PharmacyOrderSchema } from './pharmacy-order.schema';
import { toShopOrder } from './pharmacy-order-presenters';
import { PharmacyOrdersService, toPatientOrder } from './pharmacy-orders.service';
import { PharmacyPickupExpiryService } from './pharmacy-pickup-expiry.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import { PharmacyShopOrdersService } from './pharmacy-shop-orders.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

const PEPPER = 'p'.repeat(16);
const HOUR = 3_600_000;
const NOW = new Date('2026-11-29T10:00:00.000Z');
const CODE = '482913';
const sealer = () => new ParamSealer(`pharmacy-delivery-otp:${PEPPER}`);

describe('shop pickup (PH-102)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let ledger: Model<PharmacyLedgerEntry>;
  let ordersService: PharmacyOrdersService;
  let shopOrders: PharmacyShopOrdersService;
  let expiry: PharmacyPickupExpiryService;
  let adjustStock: jest.Mock;
  let providerRefund: jest.Mock;
  let seq = 0;
  const unitId = new Types.ObjectId();
  const owner = {
    id: unitId.toHexString(),
    kind: 'pharmacy',
    status: 'verified',
    role: 'owner',
    permissions: [],
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph102' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    ledger = conn.model(PharmacyLedgerEntry.name, PharmacyLedgerSchema);
    const carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    const shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    const products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    const categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([orders.init(), ledger.init()]);
    adjustStock = jest.fn().mockResolvedValue(undefined);
    providerRefund = jest.fn(async (r: { amountPaise: number }) => ({
      refundId: `rf_${++seq}`,
      status: 'processed' as const,
      amountPaise: r.amountPaise,
    }));
    const provider = { refund: providerRefund };
    const ledgerService = new PharmacyLedgerService(ledger, orders, shops);
    const refunds = new PharmacyRefundService(orders, provider as never, ledgerService);
    ordersService = new PharmacyOrdersService(
      orders,
      carts,
      shops,
      products,
      categories,
      provider as never,
      {} as never,
      { get: () => PEPPER } as never,
      {} as never,
      { adjustStock } as never,
      refunds,
      ledgerService,
    );
    const workspaces = { open: () => Promise.resolve(owner) };
    shopOrders = new PharmacyShopOrdersService(
      orders,
      { find: () => ({ exec: () => Promise.resolve([]) }) } as never,
      workspaces as never,
      ordersService,
    );
    expiry = new PharmacyPickupExpiryService(orders, ordersService);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([orders.deleteMany({}), ledger.deleteMany({})]);
    adjustStock.mockClear();
    providerRefund.mockClear();
  });

  async function pickupOrder(
    status: 'packed' | 'ready_for_pickup',
    opts: { readyHoursAgo?: number; fulfilment?: 'pickup' | 'delivery' } = {},
  ) {
    const n = ++seq;
    const _id = new Types.ObjectId();
    const readyAt = new Date(NOW.getTime() - (opts.readyHoursAgo ?? 0) * HOUR);
    return orders.create({
      _id,
      number: `PH-20261129-${String(1000 + n)}`,
      userId: new Types.ObjectId(),
      unitId,
      shop: {
        slug: 'demo',
        name: 'Demo',
        phone: '+919876543210',
        addressLine: '1 Road',
        city: 'Lucknow',
      },
      fulfilment: opts.fulfilment ?? 'pickup',
      items: [
        {
          productId: new Types.ObjectId(),
          name: 'Item',
          qty: 2,
          mrpPaise: 5000,
          pricePaise: 4000,
          gstPercent: 12,
          linePaise: 8000,
          gstIncludedPaise: 857,
        },
      ],
      bill: {
        itemsPaise: 8000,
        deliveryFeePaise: 0,
        gstIncludedPaise: 857,
        totalPaise: 8000,
        mrpTotalPaise: 10000,
        freeDeliveryApplied: false,
        amountToFreeDeliveryPaise: null,
        minOrderPaise: 0,
        amountToMinimumPaise: 0,
      },
      address: null,
      phone: '+919876543210',
      payment: {
        method: 'online',
        status: 'paid',
        gateway: 'demo',
        gatewayOrderId: `order_${n}`,
        amountPaise: 8000,
        paymentId: `pay_${n}`,
        paidAt: readyAt,
        refundedPaise: 0,
      },
      status,
      statusHistory: [
        { status: 'packed', at: readyAt, actor: 'shop', note: null },
        ...(status === 'ready_for_pickup'
          ? [{ status: 'ready_for_pickup', at: readyAt, actor: 'shop', note: null }]
          : []),
      ],
      deliveryOtpHash: hashSecret(PEPPER, `pharmacy-delivery-otp:${_id.toHexString()}`, CODE),
      deliveryOtpSealed: sealer().seal({ 0: CODE }),
      idempotencyKey: `key-${String(n).padStart(8, '0')}`,
      requestHash: 'r',
    });
  }
  const reload = (id: Types.ObjectId) => orders.findById(id).exec();
  const failure = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as AppException;
    }
    throw new Error('expected a failure');
  };
  const open = (s: string) => sealer().open(s)[0] ?? null;

  it('runs the whole lifecycle: ready, code, picked up, eligible, ledger', async () => {
    const o = await pickupOrder('packed');
    const id = o._id.toHexString();
    const ready = await shopOrders.ready('a', owner.id, id);
    expect(ready.status).toBe('ready_for_pickup');
    expect(ready.actions).toEqual(['cancelled', 'picked_up']);
    expect(ready.settlementEligible).toBe(false);
    expect(PharmacyShopOrderSchema.safeParse(ready).error?.issues ?? []).toEqual([]);
    expect(JSON.stringify(ready)).not.toContain(CODE);

    // The patient sees the code while it is ready, with the deadline.
    const mine = toPatientOrder((await reload(o._id))!, open);
    expect(OrderShape.safeParse(mine).success).toBe(true);
    expect(mine.pickupCode).toBe(CODE);
    expect(mine.deliveryOtp).toBeNull();
    expect(mine.pickupBy).not.toBeNull();

    const done = await shopOrders.pickedUp('a', owner.id, id, { code: CODE });
    expect(done.status).toBe('picked_up');
    expect(done.settlementEligible).toBe(true);
    expect(toPatientOrder((await reload(o._id))!, open).pickupCode).toBeNull();
    const entries = await ledger.find({ orderId: o._id }).exec();
    expect(entries.map((e) => e.type).sort()).toEqual(['commission', 'sale']);
    expect(entries.every((e) => e.eligibleAt !== null)).toBe(true);
    // Done is done.
    const again = await failure(shopOrders.pickedUp('a', owner.id, id, { code: CODE }));
    expect(again.code).toBe('CONFLICT');
  });

  it('keeps pickup and delivery apart', async () => {
    const delivery = await pickupOrder('packed', { fulfilment: 'delivery' });
    const d = await failure(shopOrders.ready('a', owner.id, delivery._id.toHexString()));
    expect(d.code).toBe('CONFLICT');
    const pickup = await pickupOrder('packed');
    const id = pickup._id.toHexString();
    expect((await failure(shopOrders.dispatch('a', owner.id, id))).code).toBe('CONFLICT');
    expect((await failure(shopOrders.pickedUp('a', owner.id, id, { code: CODE }))).code).toBe(
      'CONFLICT',
    );
  });

  it('counts wrong codes and locks at the limit, refusing even the right code', async () => {
    const o = await pickupOrder('ready_for_pickup');
    const id = o._id.toHexString();
    const bad = await failure(shopOrders.pickedUp('a', owner.id, id, { code: '12' }));
    expect(bad.code).toBe('VALIDATION_FAILED');
    for (let i = 1; i < PHARMACY_PICKUP_CODE_ATTEMPTS; i += 1) {
      const e = await failure(shopOrders.pickedUp('a', owner.id, id, { code: '000000' }));
      expect(e.code).toBe('OTP_INVALID');
      expect(e).toMatchObject({ details: { attemptsLeft: PHARMACY_PICKUP_CODE_ATTEMPTS - i } });
    }
    const last = await failure(shopOrders.pickedUp('a', owner.id, id, { code: '000000' }));
    expect(last.code).toBe('OTP_LOCKED');
    const right = await failure(shopOrders.pickedUp('a', owner.id, id, { code: CODE }));
    expect(right.code).toBe('OTP_LOCKED');
    const locked = (await reload(o._id))!;
    expect(locked.status).toBe('ready_for_pickup');
    const view = toShopOrder(locked, 'Asha', { role: 'owner', permissions: [] });
    expect(view).toMatchObject({ pickupLocked: true, pickupAttemptsLeft: 0 });
  });

  describe('expiry', () => {
    it('cancels at the window boundary only, with a full refund and one restock', async () => {
      const w = PHARMACY_PICKUP_WINDOW_HOURS;
      const late = await pickupOrder('ready_for_pickup', { readyHoursAgo: w + 1 });
      const onTime = await pickupOrder('ready_for_pickup', { readyHoursAgo: w });
      const inside = await pickupOrder('ready_for_pickup', { readyHoursAgo: w - 1 });
      const packed = await pickupOrder('packed', { readyHoursAgo: w + 10 });
      expect(await expiry.expireUncollected(NOW)).toEqual({ cancelled: 2, skipped: 0, failed: 0 });
      for (const o of [late, onTime]) {
        const a = (await reload(o._id))!;
        expect(a.status).toBe('cancelled');
        expect(a.statusHistory.at(-1)).toMatchObject({ status: 'cancelled', actor: 'system' });
        expect(a.payment.status).toBe('refunded');
        expect(a.payment.refundedPaise).toBe(8000);
      }
      expect((await reload(inside._id))?.status).toBe('ready_for_pickup');
      expect((await reload(packed._id))?.status).toBe('packed');
      expect(adjustStock).toHaveBeenCalledTimes(2);
      expect(providerRefund).toHaveBeenCalledTimes(2);
    });

    it('is idempotent: a second run changes nothing', async () => {
      await pickupOrder('ready_for_pickup', { readyHoursAgo: PHARMACY_PICKUP_WINDOW_HOURS + 1 });
      await expiry.expireUncollected(NOW);
      adjustStock.mockClear();
      providerRefund.mockClear();
      expect(await expiry.expireUncollected(NOW)).toEqual({ cancelled: 0, skipped: 0, failed: 0 });
      expect(adjustStock).not.toHaveBeenCalled();
      expect(providerRefund).not.toHaveBeenCalled();
    });

    it('skips an order the shop completed meanwhile', async () => {
      const o = await pickupOrder('ready_for_pickup', {
        readyHoursAgo: PHARMACY_PICKUP_WINDOW_HOURS + 1,
      });
      const real = ordersService.byId.bind(ordersService);
      const spy = jest.spyOn(ordersService, 'byId').mockImplementationOnce(async (id) => {
        const stale = await real(id);
        await shopOrders.pickedUp('a', owner.id, id, { code: CODE });
        return stale;
      });
      const r = await expiry.expireUncollected(NOW);
      spy.mockRestore();
      expect(r).toEqual({ cancelled: 0, skipped: 1, failed: 0 });
      expect((await reload(o._id))?.status).toBe('picked_up');
      expect(providerRefund).not.toHaveBeenCalled();
    });
  });
});
