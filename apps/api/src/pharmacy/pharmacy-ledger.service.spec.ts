import { PHARMACY_ORDER_STATUSES } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { LEDGER_TYPES, PharmacyLedgerEntry, PharmacyLedgerSchema } from './pharmacy-ledger.schema';
import { PharmacyLedgerService, commissionOf } from './pharmacy-ledger.service';
import { PharmacyOrder, PharmacyOrderSchema } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyPaymentsService } from './pharmacy-payments.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

/** A small seeded generator, so a failing history can be run again. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

const SECRETS = ['Secret Patient', 'Secret Street 12', 'Secret Medicine 500', '+919811122233'];

describe('PharmacyLedgerService (PH-60)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let shops: Model<PharmacyShop>;
  let ledger: Model<PharmacyLedgerEntry>;
  let ledgerService: PharmacyLedgerService;
  let ordersService: PharmacyOrdersService;
  let refunds: PharmacyRefundService;
  let payments: PharmacyPaymentsService;
  let providerRefund: jest.Mock;
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph60' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    ledger = conn.model(PharmacyLedgerEntry.name, PharmacyLedgerSchema);
    const carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    const products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    const categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await Promise.all([orders.init(), ledger.init(), shops.init()]);

    providerRefund = jest.fn(async (r: { amountPaise: number }) => ({
      refundId: `rf_${++seq}`,
      status: 'processed' as const,
      amountPaise: r.amountPaise,
    }));
    const provider = { refund: providerRefund };
    ledgerService = new PharmacyLedgerService(ledger, orders, shops);
    refunds = new PharmacyRefundService(orders, provider as never, ledgerService);
    ordersService = new PharmacyOrdersService(
      orders,
      carts,
      shops,
      products,
      categories,
      provider as never,
      {} as never,
      { get: () => 'p'.repeat(16) } as never,
      {} as never,
      { adjustStock: jest.fn().mockResolvedValue(undefined) } as never,
      refunds,
      ledgerService,
    );
    payments = new PharmacyPaymentsService(
      orders,
      provider as never,
      { addHandler: () => undefined } as never,
      null as never,
      ordersService,
      refunds,
    );
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([orders.deleteMany({}), ledger.deleteMany({}), shops.deleteMany({})]);
    providerRefund.mockClear();
  });

  interface Made {
    unitId: Types.ObjectId;
    items: number;
    fee: number;
    percent: number;
  }

  /** A shop with a commission percent, and an unpaid order of it. */
  async function newOrder(m: { items: number; fee: number; percent?: number }) {
    const n = ++seq;
    const unitId = new Types.ObjectId();
    await shops.create({
      unitId,
      slug: `shop-${n}`,
      name: 'Shop',
      phone: '+919876543210',
      addressLine: 'x',
      city: 'Lucknow',
      state: 'UP',
      pincode: '226001',
      licence: { number: 'L', documentUrl: null },
      delivery: { enabled: true, area: { type: 'pincodes', pincodes: ['226001'] } },
      commissionPercent: m.percent ?? 0,
    });
    const gst = Math.round((m.items * 12) / 112);
    const order = await orders.create({
      number: `PH-20261127-${String(1000 + n)}`,
      userId: new Types.ObjectId(),
      unitId,
      shop: { slug: `shop-${n}`, name: 'Shop' },
      fulfilment: 'delivery',
      items: [
        {
          productId: new Types.ObjectId(),
          name: 'Secret Medicine 500',
          qty: 1,
          mrpPaise: m.items,
          pricePaise: m.items,
          gstPercent: 12,
          linePaise: m.items,
          gstIncludedPaise: gst,
        },
      ],
      bill: {
        itemsPaise: m.items,
        deliveryFeePaise: m.fee,
        gstIncludedPaise: gst,
        totalPaise: m.items + m.fee,
      },
      address: { name: 'Secret Patient', line1: 'Secret Street 12', pincode: '226001' },
      phone: '+919811122233',
      payment: {
        method: 'online',
        status: 'pending',
        gateway: 'demo',
        gatewayOrderId: `order_${n}`,
        amountPaise: m.items + m.fee,
      },
      status: 'payment_pending',
      deliveryOtpHash: 'h',
      deliveryOtpSealed: 's',
      idempotencyKey: `key-${String(n).padStart(8, '0')}`,
      requestHash: 'r',
    });
    return { order, made: { unitId, ...m, percent: m.percent ?? 0 } as Made };
  }

  const fresh = async (id: Types.ObjectId) => (await orders.findById(id).exec())!;
  const pay = async (id: Types.ObjectId, paymentId = `pay_${++seq}`) =>
    ordersService.markPaid(await fresh(id), { paymentId, at: new Date('2026-11-27T05:00:00Z') });
  async function deliver(id: Types.ObjectId) {
    let o = await fresh(id);
    o = await ordersService.moveTo(o, 'accepted', 'shop');
    o = await ordersService.moveTo(o, 'packed', 'shop');
    o = await ordersService.moveTo(o, 'dispatched', 'shop');
    o = await ordersService.moveTo(o, 'out_for_delivery', 'doqto_delivery');
    return ordersService.moveTo(o, 'delivered', 'doqto_delivery');
  }
  const sum = async (id: Types.ObjectId) =>
    (await ledgerService.entriesFor(id)).reduce((n, e) => n + e.amountPaise, 0);

  describe('what each order step writes', () => {
    it('payment writes the sale (items) and the delivery fee, in the same step as the status change', async () => {
      const { order } = await newOrder({ items: 12000, fee: 3000, percent: 10 });
      expect(await ledgerService.entriesFor(order._id)).toEqual([]);
      const placed = await pay(order._id);
      expect(placed.status).toBe('placed');
      const entries = await ledgerService.entriesFor(order._id);
      expect(entries.map((e) => [e.type, e.key, e.amountPaise, e.eligibleAt])).toEqual([
        ['delivery_fee', 'fee', 3000, null],
        ['sale', 'sale', 12000, null],
      ]);
      expect(entries.every((e) => e.orderNumber === order.number && e.settlementId === null)).toBe(
        true,
      );
    });

    it('a free delivery writes no fee entry', async () => {
      const { order } = await newOrder({ items: 60000, fee: 0 });
      await pay(order._id);
      expect((await ledgerService.entriesFor(order._id)).map((e) => e.type)).toEqual(['sale']);
    });

    it('delivery writes the commission (negative, percent in meta) and makes everything eligible', async () => {
      const { order, made } = await newOrder({ items: 12345, fee: 3000, percent: 7 });
      await pay(order._id);
      const delivered = await deliver(order._id);
      const entries = await ledgerService.entriesFor(order._id);
      const commission = entries.find((e) => e.type === 'commission')!;
      expect(commission.amountPaise).toBe(-commissionOf(12345, 7));
      expect(commission.amountPaise).toBe(-864); // 12345 * 7% = 864.15
      expect(commission.meta).toEqual({ percent: 7, itemsPaise: 12345 });
      expect(entries.every((e) => e.eligibleAt !== null)).toBe(true);
      expect(entries.find((e) => e.type === 'sale')!.eligibleAt).toEqual(
        delivered.statusHistory.at(-1)!.at,
      );
      expect(await ledgerService.balanceEligible(made.unitId)).toBe(12345 - 864);
      expect(await ledgerService.balanceEligible(made.unitId, { includeDeliveryFee: true })).toBe(
        12345 - 864 + 3000,
      );
    });

    it('a 0% shop (the default) still writes a zero commission entry that records the percent', async () => {
      const { order } = await newOrder({ items: 5000, fee: 0 });
      await pay(order._id);
      await deliver(order._id);
      const c = (await ledgerService.entriesFor(order._id)).find((e) => e.type === 'commission')!;
      expect(c.amountPaise).toBe(0);
      expect(c.meta.percent).toBe(0);
    });

    it('uses the shop percent at the moment of delivery and keeps it after a later change', async () => {
      const { order, made } = await newOrder({ items: 10000, fee: 0, percent: 5 });
      await pay(order._id);
      await deliver(order._id);
      await shops.updateOne({ unitId: made.unitId }, { commissionPercent: 20 });
      await ledgerService.syncOrder(order);
      const c = (await ledgerService.entriesFor(order._id)).find((e) => e.type === 'commission')!;
      expect(c.amountPaise).toBe(-500);
      expect(c.meta.percent).toBe(5);
    });

    it('an order not delivered is never eligible: a cancelled paid order nets to zero', async () => {
      const { order, made } = await newOrder({ items: 9000, fee: 3000, percent: 10 });
      const placed = await pay(order._id);
      await ordersService.release(placed, 'rejected', 'shop', 'Out of stock');
      const entries = await ledgerService.entriesFor(order._id);
      expect(entries.map((e) => e.type).sort()).toEqual(['delivery_fee', 'refund', 'sale']);
      expect(entries.every((e) => e.eligibleAt === null)).toBe(true);
      expect(await sum(order._id)).toBe(0);
      expect(await ledgerService.balanceEligible(made.unitId)).toBe(0);
    });

    it('an order that expired unpaid writes nothing', async () => {
      const { order } = await newOrder({ items: 9000, fee: 3000 });
      await ordersService.release(await fresh(order._id), 'expired', 'system');
      expect(await ledgerService.entriesFor(order._id)).toEqual([]);
    });

    it('a partial refund after delivery is a negative eligible entry, keyed by the refund key', async () => {
      const { order, made } = await newOrder({ items: 10000, fee: 0, percent: 10 });
      await pay(order._id);
      await deliver(order._id);
      await refunds.refund(order, { reason: 'wrong item', amountPaise: 2500, key: 'part-1' });
      const entries = await ledgerService.entriesFor(order._id);
      const r = entries.find((e) => e.type === 'refund')!;
      expect(r).toMatchObject({ key: 'part-1', amountPaise: -2500 });
      expect(r.eligibleAt).not.toBeNull();
      expect(await ledgerService.balanceEligible(made.unitId)).toBe(10000 - 1000 - 2500);
    });

    it('a refund the gateway has only accepted is written once it is processed', async () => {
      providerRefund.mockResolvedValueOnce({
        refundId: 'rf_slow',
        status: 'pending',
        amountPaise: 15000,
      });
      const { order } = await newOrder({ items: 12000, fee: 3000 });
      await pay(order._id);
      await refunds.refund(order, { reason: 'x' });
      expect((await ledgerService.entriesFor(order._id)).map((e) => e.type)).not.toContain(
        'refund',
      );
      await refunds.refundProcessed((await fresh(order._id)).payment.paymentId!, 'rf_slow', 15000);
      const r = (await ledgerService.entriesFor(order._id)).find((e) => e.type === 'refund')!;
      expect(r.amountPaise).toBe(-15000);
    });
  });

  describe('replays never write twice', () => {
    it('a webhook replay for the same payment', async () => {
      const { order } = await newOrder({ items: 8000, fee: 3000 });
      const event = {
        type: 'payment.captured' as const,
        orderId: order.payment.gatewayOrderId,
        paymentId: 'pay_replay',
        amountPaise: 11000,
        at: new Date('2026-11-27T05:00:00Z'),
      };
      await payments.handle(event as never);
      await payments.handle(event as never);
      await payments.handle(event as never);
      expect(await ledger.countDocuments({ orderId: order._id })).toBe(2);
      expect(await sum(order._id)).toBe(11000);
    });

    it('a retry of the same refund key, and the gateway confirming it after', async () => {
      const { order } = await newOrder({ items: 10000, fee: 0 });
      await pay(order._id);
      await refunds.refund(order, { reason: 'a', amountPaise: 1000, key: 'k1' });
      await refunds.refund(order, { reason: 'a', amountPaise: 1000, key: 'k1' });
      await refunds.refundProcessed((await fresh(order._id)).payment.paymentId!, 'rf_x', 1000);
      expect(await ledger.countDocuments({ orderId: order._id, type: 'refund' })).toBe(1);
      expect(await sum(order._id)).toBe(10000 - 1000);
    });

    it('two different partial refunds are two entries', async () => {
      const { order } = await newOrder({ items: 10000, fee: 0 });
      await pay(order._id);
      await refunds.refund(order, { reason: 'a', amountPaise: 1000, key: 'k1' });
      await refunds.refund(order, { reason: 'b', amountPaise: 700, key: 'k2' });
      expect(await ledger.countDocuments({ orderId: order._id, type: 'refund' })).toBe(2);
      expect(await sum(order._id)).toBe(10000 - 1700);
    });

    it('delivering twice and syncing in parallel leave one of each entry', async () => {
      const { order } = await newOrder({ items: 10000, fee: 3000, percent: 5 });
      await pay(order._id);
      await deliver(order._id);
      await Promise.all(Array.from({ length: 6 }, () => ledgerService.onDelivered(order)));
      await ledgerService.syncOrder(order);
      const types = (await ledgerService.entriesFor(order._id)).map((e) => e.type).sort();
      expect(types).toEqual(['commission', 'delivery_fee', 'sale']);
    });

    it('a missed hook is repaired by the next call', async () => {
      const { order } = await newOrder({ items: 10000, fee: 0 });
      await pay(order._id);
      await ledger.deleteMany({ orderId: order._id });
      await ledgerService.syncOrder(order);
      expect((await ledgerService.entriesFor(order._id)).map((e) => e.type)).toEqual(['sale']);
    });
  });

  describe('reads', () => {
    it('sumFor adds a shop by type in a period, and entriesFor is one order', async () => {
      const a = await newOrder({ items: 10000, fee: 3000, percent: 10 });
      await pay(a.order._id);
      await deliver(a.order._id);
      await refunds.refund(a.order, { reason: 'x', amountPaise: 500, key: 'p' });
      const all = await ledgerService.sumFor(
        a.made.unitId,
        new Date('2000-01-01'),
        new Date('2100-01-01'),
      );
      expect(all).toEqual({
        sale: 10000,
        delivery_fee: 3000,
        commission: -1000,
        refund: -500,
        net: 11500,
      });
      // Nothing in a period before the payment, and another shop sees none of it.
      expect(
        (await ledgerService.sumFor(a.made.unitId, new Date('2000-01-01'), new Date('2026-11-01')))
          .net,
      ).toBe(0);
      const b = await newOrder({ items: 100, fee: 0 });
      expect(
        (await ledgerService.sumFor(b.made.unitId, new Date('2000-01-01'), new Date('2100-01-01')))
          .net,
      ).toBe(0);
    });
  });

  describe('privacy', () => {
    it('no entry carries a name, phone, address or medicine name', async () => {
      const { order } = await newOrder({ items: 12000, fee: 3000, percent: 10 });
      await pay(order._id);
      await deliver(order._id);
      await refunds.refund(order, {
        reason: 'Secret Medicine 500 was damaged',
        amountPaise: 400,
        key: 'p',
      });
      const json = JSON.stringify(await ledger.find({}).lean().exec());
      for (const s of SECRETS) expect(json).not.toContain(s);
      expect(json).not.toMatch(/damaged/);
      for (const e of await ledger.find({}).lean().exec()) {
        expect(Object.keys(e).sort()).toEqual(
          [
            '__v',
            '_id',
            'amountPaise',
            'at',
            'eligibleAt',
            'key',
            'meta',
            'orderId',
            'orderNumber',
            'settlementId',
            'type',
            'unitId',
          ].sort(),
        );
        for (const v of Object.values(e.meta)) expect(typeof v).toBe('number');
      }
    });
  });

  describe('indexes', () => {
    it('has the unit and time, settlement and unique order, type and key indexes', () => {
      const idx = PharmacyLedgerSchema.indexes();
      const find = (k: Record<string, unknown>) =>
        idx.find(([key]) => JSON.stringify(key) === JSON.stringify(k));
      expect(find({ unitId: 1, at: 1 })).toBeDefined();
      expect(find({ settlementId: 1 })).toBeDefined();
      expect(find({ orderId: 1, type: 1, key: 1 })?.[1]).toMatchObject({ unique: true });
    });
  });

  describe('20 random order histories: the ledger adds up to what the order says', () => {
    const KINDS = [
      'unpaid_expired',
      'rejected',
      'unanswered_expired',
      'cancelled_after_accept',
      'delivered',
      'delivered_partial_refunds',
      'delivered_full_refund',
      'partial_refund_then_delivered',
    ] as const;

    for (let i = 0; i < 20; i += 1) {
      const kind = KINDS[i % KINDS.length]!;
      it(`history ${i + 1} (${kind}, seed ${i + 1})`, async () => {
        const rnd = mulberry32(i + 1);
        const items = between(rnd, 500, 90_000);
        const fee = rnd() < 0.5 ? 0 : between(rnd, 1000, 6000);
        const percent = [0, 0, 5, 10, 12, 15][between(rnd, 0, 5)]!;
        const { order, made } = await newOrder({ items, fee, percent });
        const total = items + fee;

        if (kind === 'unpaid_expired') {
          await ordersService.release(await fresh(order._id), 'expired', 'system');
        } else {
          const placed = await pay(order._id);
          if (kind === 'rejected')
            await ordersService.release(placed, 'rejected', 'shop', 'No stock');
          else if (kind === 'unanswered_expired')
            await ordersService.release(placed, 'expired', 'system');
          else if (kind === 'cancelled_after_accept') {
            const accepted = await ordersService.moveTo(placed, 'accepted', 'shop');
            await ordersService.release(accepted, 'cancelled', 'shop', 'Closed');
          } else {
            if (kind === 'partial_refund_then_delivered') {
              await refunds.refund(order, {
                reason: 'x',
                amountPaise: between(rnd, 1, total - 1),
                key: 'early',
              });
            }
            await deliver(order._id);
            if (kind === 'delivered_partial_refunds') {
              let left = total;
              for (let k = 1; k <= between(rnd, 1, 3); k += 1) {
                const part = between(rnd, 1, Math.max(1, Math.floor(left / 3)));
                await refunds.refund(order, { reason: 'x', amountPaise: part, key: `p${k}` });
                left -= part;
              }
            }
            if (kind === 'delivered_full_refund') await refunds.refund(order, { reason: 'x' });
          }
        }

        // What the order's own totals say.
        const o = await fresh(order._id);
        const paid = o.payment.paymentId ? o.bill.totalPaise : 0;
        const commission =
          o.status === 'delivered' ? 0 - commissionOf(o.bill.itemsPaise, percent) || 0 : 0;
        const expected = paid - o.payment.refundedPaise + commission;

        const entries = await ledgerService.entriesFor(order._id);
        expect(entries.reduce((n, e) => n + e.amountPaise, 0)).toBe(expected);
        const by = (t: string) =>
          entries.filter((e) => e.type === t).reduce((n, e) => n + e.amountPaise, 0);
        expect(by('sale') + by('delivery_fee')).toBe(paid);
        expect(0 - by('refund')).toBe(o.payment.refundedPaise);
        expect(by('commission')).toBe(commission);
        for (const e of entries) expect(Number.isInteger(e.amountPaise)).toBe(true);
        for (const t of LEDGER_TYPES) {
          if (t !== 'refund')
            expect(entries.filter((e) => e.type === t).length).toBeLessThanOrEqual(1);
        }

        // Eligible for the shop only when delivered.
        const delivered = o.status === 'delivered';
        expect(entries.every((e) => (e.eligibleAt !== null) === delivered)).toBe(true);
        // The shop's balance leaves the delivery fee out, so also the part of a refund that gave it back.
        const feeRefunded = entries.reduce((n, e) => n + (e.meta['feePaise'] ?? 0), 0);
        expect(await ledgerService.balanceEligible(made.unitId)).toBe(
          delivered ? by('sale') + by('commission') + by('refund') + feeRefunded : 0,
        );
        // A cancelled or expired order leaves no money behind.
        if (!delivered) expect(expected).toBe(0);
        expect(PHARMACY_ORDER_STATUSES).toContain(o.status);
      });
    }
  });
});
