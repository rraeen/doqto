import { PharmacyRevenueSchema } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { PharmacyLedgerEntry, PharmacyLedgerSchema } from './pharmacy-ledger.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { istDay } from './pharmacy-invoice-math';
import { PharmacyOrder, PharmacyOrderSchema } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import { addDays, periodStart, PharmacyRevenueService } from './pharmacy-revenue.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

interface Member {
  role: 'owner' | 'staff';
  permissions: string[];
}
const members = new Map<string, Member>();
const workspaces = {
  open: async (accountId: string, unitId: string) => {
    const m = members.get(accountId);
    if (!m) throw AppException.notFound('Not found');
    return { id: unitId, kind: 'pharmacy', status: 'verified', ...m };
  },
};
const OWNER = 'a'.repeat(24);
const MANAGER = 'b'.repeat(24);
const PHARMACIST = 'c'.repeat(24);
const NOBODY = 'd'.repeat(24);
const STRANGER = 'e'.repeat(24);

const PERSON = ['Secret Patient', 'Secret Street 12', '+919811122233'];

describe('PharmacyRevenueService (PH-61)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let categories: Model<PharmacyCategory>;
  let ledger: Model<PharmacyLedgerEntry>;
  let ledgerService: PharmacyLedgerService;
  let ordersService: PharmacyOrdersService;
  let refunds: PharmacyRefundService;
  let service: PharmacyRevenueService;
  let seq = 0;
  const unitId = new Types.ObjectId();
  const u = unitId.toHexString();

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph61' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    ledger = conn.model(PharmacyLedgerEntry.name, PharmacyLedgerSchema);
    const carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    await Promise.all([orders.init(), ledger.init(), shops.init()]);
    const provider = {
      refund: async (r: { amountPaise: number }) => ({
        refundId: `rf_${++seq}`,
        status: 'processed' as const,
        amountPaise: r.amountPaise,
      }),
    };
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
    service = new PharmacyRevenueService(
      ledger,
      orders,
      products,
      categories,
      ledgerService,
      workspaces as never,
    );
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [orders, ledger, shops, products, categories].map((m) =>
        (m as Model<unknown>).deleteMany({}),
      ),
    );
    members.clear();
    members.set(OWNER, { role: 'owner', permissions: [] });
    members.set(MANAGER, {
      role: 'staff',
      permissions: ['orders', 'products', 'categories', 'dispatch', 'shopProfile', 'shopSettings'],
    });
    members.set(PHARMACIST, { role: 'staff', permissions: ['orders', 'products', 'categories'] });
    members.set(NOBODY, { role: 'staff', permissions: [] });
    await newShop(unitId, 10);
  });

  async function newShop(id: Types.ObjectId, percent: number) {
    await shops.create({
      unitId: id,
      slug: `shop-${++seq}`,
      name: 'Shop',
      phone: '+919876543210',
      addressLine: 'x',
      city: 'Lucknow',
      state: 'UP',
      pincode: '226001',
      licence: { number: 'L', documentUrl: null },
      delivery: { enabled: true, area: { type: 'pincodes', pincodes: ['226001'] } },
      commissionPercent: percent,
    });
  }

  async function product(name: string, categoryId?: Types.ObjectId, forUnit = unitId) {
    return products.create({
      unitId: forUnit,
      name,
      form: 'tablet',
      mrpPaise: 1000,
      pricePaise: 1000,
      gstPercent: 12,
      stock: 100,
      ...(categoryId ? { categoryId } : {}),
    });
  }

  /** An unpaid order for `lines` (product, qty, price) in a shop. */
  async function newOrder(
    lines: { product: Types.ObjectId; name: string; qty: number; price: number }[],
    fee = 0,
    forUnit = unitId,
  ) {
    const n = ++seq;
    const items = lines.map((l) => ({
      productId: l.product,
      name: l.name,
      qty: l.qty,
      mrpPaise: l.price,
      pricePaise: l.price,
      gstPercent: 12,
      linePaise: l.price * l.qty,
      gstIncludedPaise: 0,
    }));
    const itemsPaise = items.reduce((s, i) => s + i.linePaise, 0);
    return orders.create({
      number: `PH-20261127-${String(1000 + n)}`,
      userId: new Types.ObjectId(),
      unitId: forUnit,
      shop: { slug: 'x', name: 'x' },
      fulfilment: 'delivery',
      items,
      bill: {
        itemsPaise,
        deliveryFeePaise: fee,
        gstIncludedPaise: 0,
        totalPaise: itemsPaise + fee,
      },
      address: { name: PERSON[0], line1: PERSON[1], pincode: '226001' },
      phone: PERSON[2],
      payment: {
        method: 'online',
        status: 'pending',
        gateway: 'demo',
        gatewayOrderId: `order_${n}`,
        amountPaise: itemsPaise + fee,
      },
      status: 'payment_pending',
      deliveryOtpHash: 'h',
      deliveryOtpSealed: 's',
      idempotencyKey: `key-${String(n).padStart(8, '0')}`,
      requestHash: 'r',
    });
  }

  const fresh = async (id: Types.ObjectId) => (await orders.findById(id).exec())!;
  const pay = async (id: Types.ObjectId, at = new Date('2026-11-01T05:00:00Z')) =>
    ordersService.markPaid(await fresh(id), { paymentId: `pay_${++seq}`, at });
  async function deliver(id: Types.ObjectId, at: Date) {
    let o = await fresh(id);
    o = await ordersService.moveTo(o, 'accepted', 'shop');
    o = await ordersService.moveTo(o, 'packed', 'shop');
    o = await ordersService.moveTo(o, 'dispatched', 'shop');
    o = await ordersService.moveTo(o, 'out_for_delivery', 'doqto_delivery');
    return ordersService.moveTo(o, 'delivered', 'doqto_delivery', { at });
  }
  const today = istDay(new Date());
  const get = (query: Record<string, unknown> = {}, who = OWNER) =>
    service.revenue(who, u, { from: '2026-11-01', to: today, ...query });

  /** A realistic mix, all in November 2026 (the refunds are processed now, in `today`). */
  async function seed() {
    const cat = await categories.create({ unitId, name: 'Pain relief', slug: 'pain', order: 0 });
    const a = await product('Alpha', cat._id);
    const b = await product('Beta', cat._id);
    const c = await product('Gamma'); // no category
    const o1 = await newOrder([{ product: a._id, name: 'Alpha', qty: 2, price: 5000 }], 3000); // 10000 + fee
    const o2 = await newOrder([{ product: b._id, name: 'Beta', qty: 1, price: 8000 }], 0);
    const o3 = await newOrder([{ product: c._id, name: 'Gamma', qty: 3, price: 2000 }], 3000);
    const o4 = await newOrder([{ product: a._id, name: 'Alpha', qty: 1, price: 5000 }], 3000);
    const o5 = await newOrder([{ product: b._id, name: 'Beta', qty: 1, price: 8000 }], 0);
    const o6 = await newOrder([{ product: a._id, name: 'Alpha', qty: 1, price: 5000 }], 0);
    const o7 = await newOrder([{ product: c._id, name: 'Gamma', qty: 1, price: 2000 }], 0);
    for (const o of [o1, o2, o3, o4, o5, o6]) await pay(o._id);
    await deliver(o1._id, new Date('2026-11-10T06:00:00Z')); // delivered
    await deliver(o2._id, new Date('2026-11-11T06:00:00Z')); // delivered, then partly refunded
    await refunds.refund(await fresh(o2._id), { reason: 'x', amountPaise: 2500, key: 'part' });
    await deliver(o3._id, new Date('2026-11-12T06:00:00Z')); // delivered, then fully refunded
    await refunds.refund(await fresh(o3._id), { reason: 'x' });
    await ordersService.release(await fresh(o4._id), 'rejected', 'shop', 'No stock'); // rejected (paid)
    const accepted = await ordersService.moveTo(await fresh(o5._id), 'accepted', 'shop');
    await ordersService.release(accepted, 'cancelled', 'shop', 'Closed'); // cancelled (paid)
    // o6 stays paid and waiting (in flight); o7 expires unpaid.
    await ordersService.release(await fresh(o7._id), 'expired', 'system');
    return { a, b, c, cat, o: [o1, o2, o3, o4, o5, o6, o7] };
  }

  describe('the figures are the ledger sums', () => {
    it('match the ledger for delivered, refunded, partly refunded, cancelled, rejected and in-flight orders', async () => {
      await seed();
      const r = await get();
      expect(PharmacyRevenueSchema.safeParse(r).success).toBe(true);

      const all = await ledgerService.sumFor(
        unitId,
        new Date('2000-01-01'),
        new Date('2100-01-01'),
      );
      // Delivered: o1 10000, o2 8000, o3 6000. Commission 10% of each.
      expect(r.totals.orders).toBe(3);
      expect(r.totals.deliveredSalesPaise).toBe(24000);
      expect(r.totals.commissionPaise).toBe(2400);
      // o2: 2,500 of the items back. o3: the whole payment back (9,000), of which the 3,000 fee is not the shop's.
      expect(r.totals.refundsPaise).toBe(2500 + 6000);
      // The fee is 3,000 on o1 and on o3, less the 3,000 refunded on o3.
      expect(r.totals.deliveryFeesPaise).toBe(3000);

      // The same numbers as the ledger says, to the paisa.
      expect(-all.commission).toBe(r.totals.commissionPaise);
      expect(all.sale + all.delivery_fee + all.refund).toBe(
        r.totals.deliveredSalesPaise +
          r.totals.deliveryFeesPaise -
          r.totals.refundsPaise +
          r.awaitingDelivery.salesPaise +
          r.awaitingDelivery.deliveryFeesPaise,
      );
      expect(r.totals.netPaise).toBe(
        r.totals.deliveredSalesPaise - r.totals.commissionPaise - r.totals.refundsPaise,
      );
      // Everything delivered is unsettled: the shop is owed exactly the net, and the fee on top is separate.
      expect(r.payableNowPaise).toBe(r.totals.netPaise);
      expect(r.payableNowPaise).toBe(await ledgerService.balanceEligible(unitId));
      expect(r.payableNowWithDeliveryFeesPaise).toBe(
        r.totals.netPaise + r.totals.deliveryFeesPaise,
      );
      expect(r.totals.averageOrderPaise).toBe(8000);

      // The periods add up to the totals.
      expect(r.periods.reduce((n, p) => n + p.deliveredSalesPaise, 0)).toBe(
        r.totals.deliveredSalesPaise,
      );
      expect(r.periods.reduce((n, p) => n + p.netPaise, 0)).toBe(r.totals.netPaise);
    });

    it('in flight: counts a paid order waiting, and nothing for a cancelled or rejected one', async () => {
      await seed();
      const r = await get();
      expect(r.awaitingDelivery).toEqual({ salesPaise: 5000, deliveryFeesPaise: 0 });
    });

    it('dates the refunds by the day they were processed and the sales by delivery', async () => {
      await seed();
      const r = await get();
      const byStart = Object.fromEntries(r.periods.map((p) => [p.start, p]));
      expect(byStart['2026-11-10']).toMatchObject({
        orders: 1,
        deliveredSalesPaise: 10000,
        refundsPaise: 0,
      });
      expect(byStart['2026-11-11']).toMatchObject({ orders: 1, deliveredSalesPaise: 8000 });
      expect(byStart['2026-11-12']).toMatchObject({ orders: 1, deliveredSalesPaise: 6000 });
      expect(byStart[today]?.refundsPaise).toBe(r.totals.refundsPaise);
      // Commission is on the delivery day.
      expect(byStart['2026-11-10']?.commissionPaise).toBe(1000);
      expect(byStart['2026-11-11']?.netPaise).toBe(8000 - 800);
    });

    it('a shorter range keeps only what falls in it, and the shop is owed the same whatever the range', async () => {
      await seed();
      const r = await get({ from: '2026-11-11', to: '2026-11-11' });
      expect(r.totals).toMatchObject({
        orders: 1,
        deliveredSalesPaise: 8000,
        commissionPaise: 800,
        refundsPaise: 0,
      });
      expect(r.periods).toHaveLength(1);
      const full = await get();
      expect(r.payableNowPaise).toBe(full.payableNowPaise);
    });
  });

  describe('periods', () => {
    it('cut at IST midnight, by day, week from Monday, and month', async () => {
      const p = await product('Alpha');
      const late = await newOrder([{ product: p._id, name: 'Alpha', qty: 1, price: 1000 }]);
      const early = await newOrder([{ product: p._id, name: 'Alpha', qty: 2, price: 1000 }]);
      await pay(late._id);
      await pay(early._id);
      // 18:29:59 UTC is 23:59:59 on 30 November in India; 18:30:00 UTC is 00:00:00 on 1 December.
      await deliver(late._id, new Date('2026-11-30T18:29:59Z'));
      await deliver(early._id, new Date('2026-11-30T18:30:00Z'));

      const day = await service.revenue(OWNER, u, { from: '2026-11-28', to: '2026-12-03' });
      expect(day.periods.map((x) => x.start)).toEqual([
        '2026-11-28',
        '2026-11-29',
        '2026-11-30',
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
      ]);
      expect(day.periods.find((x) => x.start === '2026-11-30')).toMatchObject({
        orders: 1,
        deliveredSalesPaise: 1000,
      });
      expect(day.periods.find((x) => x.start === '2026-12-01')).toMatchObject({
        orders: 1,
        deliveredSalesPaise: 2000,
      });

      // 28 and 29 November are Saturday and Sunday: the week of Monday 23rd.
      const week = await service.revenue(OWNER, u, {
        from: '2026-11-28',
        to: '2026-12-03',
        granularity: 'week',
      });
      expect(week.periods.map((x) => x.start)).toEqual(['2026-11-23', '2026-11-30']);
      expect(week.periods[1]).toMatchObject({ orders: 2, deliveredSalesPaise: 3000 });

      const month = await service.revenue(OWNER, u, {
        from: '2026-11-28',
        to: '2026-12-03',
        granularity: 'month',
      });
      expect(month.periods.map((x) => x.start)).toEqual(['2026-11-01', '2026-12-01']);
      expect(month.periods[0]).toMatchObject({ orders: 1, deliveredSalesPaise: 1000 });
      expect(month.periods[1]).toMatchObject({ orders: 1, deliveredSalesPaise: 2000 });
    });

    it('fills empty periods with zeros and a shop with no sales has nothing', async () => {
      const r = await service.revenue(OWNER, u, { from: '2026-11-01', to: '2026-11-07' });
      expect(r.periods).toHaveLength(7);
      for (const p of r.periods) {
        expect(p).toMatchObject({
          orders: 0,
          deliveredSalesPaise: 0,
          commissionPaise: 0,
          refundsPaise: 0,
          netPaise: 0,
          deliveryFeesPaise: 0,
        });
      }
      expect(r.totals.averageOrderPaise).toBe(0);
      expect(r.payableNowPaise).toBe(0);
      expect(r.topProducts).toEqual([]);
      expect(r.categories).toEqual([]);
      expect(r.ended).toEqual({ rejected: 0, cancelled: 0, expired: 0, total: 0, ratePercent: 0 });
    });

    it('has the period start helpers right', () => {
      expect(periodStart('2026-11-30', 'week')).toBe('2026-11-30'); // a Monday
      expect(periodStart('2026-12-06', 'week')).toBe('2026-11-30'); // a Sunday
      expect(periodStart('2026-12-07', 'week')).toBe('2026-12-07');
      expect(periodStart('2026-12-15', 'month')).toBe('2026-12-01');
      expect(periodStart('2026-12-15', 'day')).toBe('2026-12-15');
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
      expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    });

    it('defaults to the last 30 days ending today', async () => {
      const r = await service.revenue(OWNER, u, {}, new Date('2026-11-28T08:00:00Z'));
      expect(r.to).toBe('2026-11-28');
      expect(r.from).toBe('2026-10-30');
      expect(r.periods).toHaveLength(30);
    });

    it('refuses a range over 400 days, a reversed one and a bad date', async () => {
      for (const q of [
        { from: '2025-01-01', to: '2026-11-28' },
        { from: '2026-11-28', to: '2026-11-01' },
        { from: '2026-13-01' },
        { granularity: 'year' },
        { extra: 1 },
      ]) {
        await expect(service.revenue(OWNER, u, q)).rejects.toMatchObject({ status: 400 });
      }
      // From alone, far in the past, is also over the limit once `to` is today.
      await expect(
        service.revenue(OWNER, u, { from: '2020-01-01' }, new Date('2026-11-28T08:00:00Z')),
      ).rejects.toMatchObject({ status: 400 });
      const ok = await service.revenue(OWNER, u, { from: '2025-10-25', to: '2026-11-28' });
      expect(ok.periods).toHaveLength(400);
    });
  });

  describe('products, categories and ended orders', () => {
    it('lists the top products by sales from delivered orders, and splits sales by category', async () => {
      const { a, b, cat } = await seed();
      const r = await get();
      expect(r.topProducts.map((x) => [x.name, x.qty, x.salesPaise])).toEqual([
        ['Alpha', 2, 10000],
        ['Beta', 1, 8000],
        ['Gamma', 3, 6000],
      ]);
      expect(r.topProducts[0]?.productId).toBe(a._id.toHexString());
      expect(r.categories).toEqual([
        { categoryId: cat._id.toHexString(), name: 'Pain relief', qty: 3, salesPaise: 18000 },
        { categoryId: null, name: null, qty: 3, salesPaise: 6000 },
      ]);
      expect(r.categories.reduce((n, c) => n + c.salesPaise, 0)).toBe(r.totals.deliveredSalesPaise);
      void b;
    });

    it('keeps only 10 products, biggest first', async () => {
      for (let i = 1; i <= 12; i += 1) {
        const p = await product(`P${i}`);
        const o = await newOrder([{ product: p._id, name: `P${i}`, qty: 1, price: i * 100 }]);
        await pay(o._id);
        await deliver(o._id, new Date('2026-11-10T06:00:00Z'));
      }
      const r = await get();
      expect(r.topProducts).toHaveLength(10);
      expect(r.topProducts.map((x) => x.salesPaise)).toEqual([
        1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300,
      ]);
      expect(r.categories[0]?.salesPaise).toBe(r.totals.deliveredSalesPaise);
    });

    it('counts paid orders that ended without delivery, not unpaid expiries, and gives the rate', async () => {
      await seed();
      const r = await get();
      expect(r.ended).toEqual({ rejected: 1, cancelled: 1, expired: 0, total: 2, ratePercent: 40 });
      // A paid order nobody answered expires.
      const p = await product('Delta');
      const o = await newOrder([{ product: p._id, name: 'Delta', qty: 1, price: 1000 }]);
      const placed = await pay(o._id);
      await ordersService.release(placed, 'expired', 'system');
      expect((await get()).ended).toMatchObject({ expired: 1, total: 3, ratePercent: 50 });
      // Outside the range: nothing.
      expect((await get({ from: '2026-11-01', to: '2026-11-09' })).ended.total).toBe(0);
    });

    it('does not mix in another shop', async () => {
      await seed();
      const other = new Types.ObjectId();
      await newShop(other, 0);
      const p = await product('Elsewhere', undefined, other);
      const o = await newOrder(
        [{ product: p._id, name: 'Elsewhere', qty: 1, price: 99999 }],
        0,
        other,
      );
      await pay(o._id);
      await deliver(o._id, new Date('2026-11-10T06:00:00Z'));
      members.set(STRANGER, { role: 'owner', permissions: [] });
      const mine = await get();
      expect(mine.totals.deliveredSalesPaise).toBe(24000);
      expect(mine.topProducts.map((x) => x.name)).not.toContain('Elsewhere');
      const theirs = await service.revenue(STRANGER, other.toHexString(), {
        from: '2026-11-01',
        to: today,
      });
      expect(theirs.totals.deliveredSalesPaise).toBe(99999);
      expect(theirs.totals.commissionPaise).toBe(0); // the default is 0%
    });
  });

  describe('who may see it', () => {
    it('owner and manager yes; pharmacist, staff without the permission and non-members no', async () => {
      await expect(get({}, OWNER)).resolves.toBeDefined();
      await expect(get({}, MANAGER)).resolves.toBeDefined();
      for (const who of [PHARMACIST, NOBODY, STRANGER]) {
        await expect(get({}, who)).rejects.toMatchObject({ status: 403 });
      }
    });

    it('checks the role before it looks at the money', async () => {
      const spy = jest.spyOn(ledger, 'aggregate');
      await expect(get({}, PHARMACIST)).rejects.toMatchObject({ status: 403 });
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  it('has no patient, address or phone anywhere in the answer', async () => {
    await seed();
    const json = JSON.stringify(await get());
    for (const s of PERSON) expect(json).not.toContain(s);
    expect(json).not.toMatch(/patient|phone|address|userId|otp/i);
  });
});
