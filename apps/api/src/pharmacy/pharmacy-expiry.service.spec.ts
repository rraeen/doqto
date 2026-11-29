import { PHARMACY_PAYMENT_WINDOW_MINUTES, PHARMACY_SHOP_RESPONSE_MINUTES } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyCart, PharmacyCartSchema } from './pharmacy-cart.schema';
import { PharmacyExpiryJobs } from './pharmacy-expiry-jobs.service';
import { EXPIRY_BATCH, PharmacyExpiryService } from './pharmacy-expiry.service';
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

const MIN = 60_000;
const NOW = new Date('2026-11-27T10:00:00.000Z');
const ago = (minutes: number, from = NOW) => new Date(from.getTime() - minutes * MIN);

describe('PharmacyExpiryService (PH-45)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let service: PharmacyExpiryService;
  let ordersService: PharmacyOrdersService;
  let payments: PharmacyPaymentsService;
  let adjustStock: jest.Mock;
  let providerRefund: jest.Mock;
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph45' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    const carts = conn.model(PharmacyCart.name, PharmacyCartSchema);
    const shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    const products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    const categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    await orders.init();

    adjustStock = jest.fn().mockResolvedValue(undefined);
    providerRefund = jest.fn(async (r: { amountPaise: number }) => ({
      refundId: `rf_${++seq}`,
      status: 'processed' as const,
      amountPaise: r.amountPaise,
    }));
    const provider = { refund: providerRefund };
    const refunds = new PharmacyRefundService(orders, provider as never);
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
      { adjustStock } as never,
      refunds,
    );
    service = new PharmacyExpiryService(orders, ordersService);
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
    await orders.deleteMany({});
    adjustStock.mockClear();
    providerRefund.mockClear();
    jest.restoreAllMocks();
  });

  /** An order in `status`, made `madeMinutesAgo`, and (if paid) paid `paidMinutesAgo`. */
  async function order(
    status: 'placed' | 'payment_pending' | 'accepted' | 'packed',
    opts: { madeMinutesAgo: number; paidMinutesAgo?: number; items?: number },
  ) {
    const n = ++seq;
    const paid = opts.paidMinutesAgo !== undefined;
    const lines = Array.from({ length: opts.items ?? 2 }, (_, i) => ({
      productId: new Types.ObjectId(),
      name: `Item ${i}`,
      qty: i + 1,
      mrpPaise: 5000,
      pricePaise: 4000,
      gstPercent: 12,
      linePaise: 4000 * (i + 1),
      gstIncludedPaise: 100,
    }));
    return orders.create({
      number: `PH-20261127-${String(1000 + n)}`,
      userId: new Types.ObjectId(),
      unitId: new Types.ObjectId(),
      shop: { slug: 'demo', name: 'Demo' },
      fulfilment: 'delivery',
      items: lines,
      bill: { itemsPaise: 12000, totalPaise: 15000 },
      phone: '+919876543210',
      payment: {
        method: 'online',
        status: paid ? 'paid' : 'pending',
        gateway: 'demo',
        gatewayOrderId: `order_${n}`,
        amountPaise: 15000,
        paymentId: paid ? `pay_${n}` : null,
        paidAt: paid ? ago(opts.paidMinutesAgo!) : null,
      },
      status,
      statusHistory: [],
      deliveryOtpHash: 'h',
      deliveryOtpSealed: 's',
      idempotencyKey: `key-${String(n).padStart(8, '0')}`,
      requestHash: 'r',
      createdAt: ago(opts.madeMinutesAgo),
      updatedAt: ago(opts.madeMinutesAgo),
    });
  }
  const reload = (id: Types.ObjectId) => orders.findById(id).exec();

  describe('expireUnanswered', () => {
    it('expires only paid placed orders past the response window, at the minute', async () => {
      const w = PHARMACY_SHOP_RESPONSE_MINUTES;
      const late = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: w + 1 });
      const onTheMinute = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: w });
      const justInside = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: w - 1 });
      const r = await service.expireUnanswered(NOW);
      expect(r).toEqual({ expired: 2, skipped: 0, failed: 0 });
      expect((await reload(late._id))?.status).toBe('expired');
      expect((await reload(onTheMinute._id))?.status).toBe('expired');
      expect((await reload(justInside._id))?.status).toBe('placed');
    });

    it('counts from the payment, not from when the order was made', async () => {
      const paidJustNow = await order('placed', { madeMinutesAgo: 120, paidMinutesAgo: 2 });
      expect(await service.expireUnanswered(NOW)).toMatchObject({ expired: 0 });
      expect((await reload(paidJustNow._id))?.status).toBe('placed');
    });

    it('leaves accepted, packed and unpaid orders alone, whatever their age', async () => {
      const accepted = await order('accepted', { madeMinutesAgo: 600, paidMinutesAgo: 590 });
      const packed = await order('packed', { madeMinutesAgo: 600, paidMinutesAgo: 590 });
      const unpaid = await order('payment_pending', { madeMinutesAgo: 600 });
      expect(await service.expireUnanswered(NOW)).toEqual({ expired: 0, skipped: 0, failed: 0 });
      expect((await reload(accepted._id))?.status).toBe('accepted');
      expect((await reload(packed._id))?.status).toBe('packed');
      expect((await reload(unpaid._id))?.status).toBe('payment_pending');
      expect(adjustStock).not.toHaveBeenCalled();
    });

    it('gives the stock back and refunds the whole payment, and writes the history', async () => {
      const o = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30, items: 2 });
      await service.expireUnanswered(NOW);
      const after = (await reload(o._id))!;
      expect(after.status).toBe('expired');
      expect(after.stockReleased).toBe(true);
      expect(after.reason).toBe('The shop did not answer in time');
      expect(after.statusHistory.at(-1)).toMatchObject({ status: 'expired', actor: 'system' });
      expect(adjustStock).toHaveBeenCalledTimes(2);
      expect(adjustStock.mock.calls.map((c) => c[0].delta).sort()).toEqual([1, 2]);
      expect(providerRefund).toHaveBeenCalledTimes(1);
      expect(providerRefund.mock.calls[0]?.[0]).toMatchObject({
        paymentId: `pay_${(o.payment.gatewayOrderId as string).split('_')[1]}`,
        amountPaise: 15000,
      });
      expect(after.payment.status).toBe('refunded');
      expect(after.payment.refundedPaise).toBe(15000);
    });
  });

  describe('expireUnpaid', () => {
    it('expires unpaid orders past the payment window, at the minute, and restocks without a refund', async () => {
      const w = PHARMACY_PAYMENT_WINDOW_MINUTES;
      const late = await order('payment_pending', { madeMinutesAgo: w + 1 });
      const onTheMinute = await order('payment_pending', { madeMinutesAgo: w });
      const inside = await order('payment_pending', { madeMinutesAgo: w - 1 });
      const r = await service.expireUnpaid(NOW);
      expect(r).toEqual({ expired: 2, skipped: 0, failed: 0 });
      expect((await reload(late._id))?.status).toBe('expired');
      expect((await reload(onTheMinute._id))?.status).toBe('expired');
      expect((await reload(inside._id))?.status).toBe('payment_pending');
      expect(adjustStock).toHaveBeenCalledTimes(4);
      expect(providerRefund).not.toHaveBeenCalled();
      const done = (await reload(late._id))!;
      expect(done.payment.status).toBe('pending');
      expect(done.reason).toBe('The payment was not completed in time');
    });

    it('does not touch placed or accepted orders', async () => {
      await order('placed', { madeMinutesAgo: 500, paidMinutesAgo: 490 });
      await order('accepted', { madeMinutesAgo: 500, paidMinutesAgo: 490 });
      expect(await service.expireUnpaid(NOW)).toEqual({ expired: 0, skipped: 0, failed: 0 });
    });
  });

  describe('safe to run again, and at the same time', () => {
    it('a second run changes nothing: stock is restocked once and the refund goes once', async () => {
      await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30, items: 2 });
      await order('payment_pending', { madeMinutesAgo: 60, items: 2 });
      await service.expireUnanswered(NOW);
      await service.expireUnpaid(NOW);
      const stockCalls = adjustStock.mock.calls.length;
      expect(stockCalls).toBe(4);
      const again = [await service.expireUnanswered(NOW), await service.expireUnpaid(NOW)];
      expect(again).toEqual([
        { expired: 0, skipped: 0, failed: 0 },
        { expired: 0, skipped: 0, failed: 0 },
      ]);
      expect(adjustStock).toHaveBeenCalledTimes(stockCalls);
      expect(providerRefund).toHaveBeenCalledTimes(1);
    });

    it('two runs at once expire each order exactly once', async () => {
      for (let i = 0; i < 6; i += 1) {
        await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30, items: 1 });
      }
      const [a, b] = await Promise.all([
        service.expireUnanswered(NOW),
        service.expireUnanswered(NOW),
      ]);
      expect(a.expired + b.expired).toBe(6);
      expect(a.failed + b.failed).toBe(0);
      expect(await orders.countDocuments({ status: 'expired' })).toBe(6);
      expect(adjustStock).toHaveBeenCalledTimes(6);
      expect(providerRefund).toHaveBeenCalledTimes(6);
    });

    it('skips an order that the shop accepted between the list and the fresh read', async () => {
      const o = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30 });
      const real = ordersService.byId.bind(ordersService);
      jest.spyOn(ordersService, 'byId').mockImplementationOnce(async (id) => {
        await orders.updateOne({ _id: id }, { status: 'accepted' });
        return real(id);
      });
      expect(await service.expireUnanswered(NOW)).toEqual({ expired: 0, skipped: 1, failed: 0 });
      expect((await reload(o._id))?.status).toBe('accepted');
      expect(adjustStock).not.toHaveBeenCalled();
      expect(providerRefund).not.toHaveBeenCalled();
    });

    it('skips, not fails, when the order moves between the fresh read and the write (stale CONFLICT)', async () => {
      const o = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30 });
      const real = ordersService.byId.bind(ordersService);
      jest.spyOn(ordersService, 'byId').mockImplementationOnce(async (id) => {
        const stale = await real(id);
        await orders.updateOne({ _id: id }, { status: 'accepted' });
        return stale;
      });
      expect(await service.expireUnanswered(NOW)).toEqual({ expired: 0, skipped: 1, failed: 0 });
      expect((await reload(o._id))?.status).toBe('accepted');
      expect(adjustStock).not.toHaveBeenCalled();
      expect(providerRefund).not.toHaveBeenCalled();
    });

    it('treats a CONFLICT from release as a skip and goes on to the next order', async () => {
      await order('placed', { madeMinutesAgo: 90, paidMinutesAgo: 40 });
      const second = await order('placed', { madeMinutesAgo: 80, paidMinutesAgo: 30 });
      jest.spyOn(ordersService, 'release').mockImplementationOnce(() => {
        throw new AppException(409, 'CONFLICT', 'This order changed.');
      });
      const r = await service.expireUnanswered(NOW);
      expect(r).toEqual({ expired: 1, skipped: 1, failed: 0 });
      expect((await reload(second._id))?.status).toBe('expired');
    });

    it('counts a real failure and keeps going', async () => {
      await order('placed', { madeMinutesAgo: 90, paidMinutesAgo: 40 });
      const second = await order('placed', { madeMinutesAgo: 80, paidMinutesAgo: 30 });
      jest.spyOn(ordersService, 'release').mockImplementationOnce(() => {
        throw new Error('database down');
      });
      const r = await service.expireUnanswered(NOW);
      expect(r).toEqual({ expired: 1, skipped: 0, failed: 1 });
      expect((await reload(second._id))?.status).toBe('expired');
    });
  });

  describe('batches', () => {
    it('handles at most the limit, oldest first, and the next run takes the rest', async () => {
      const made = [];
      for (let i = 0; i < 5; i += 1) {
        // Older orders were made earlier: i = 0 is the oldest.
        made.push(await order('payment_pending', { madeMinutesAgo: 100 - i * 10 }));
      }
      const first = await service.expireUnpaid(NOW, 2);
      expect(first.expired).toBe(2);
      expect((await reload(made[0]!._id))?.status).toBe('expired');
      expect((await reload(made[1]!._id))?.status).toBe('expired');
      expect((await reload(made[2]!._id))?.status).toBe('payment_pending');
      const second = await service.expireUnpaid(NOW, 10);
      expect(second.expired).toBe(3);
    });

    it('defaults to 100 per run', () => {
      expect(EXPIRY_BATCH).toBe(100);
    });
  });

  describe('a payment that arrives after expiry', () => {
    it('is refunded by the webhook path and the order stays expired', async () => {
      const o = await order('payment_pending', { madeMinutesAgo: 30 });
      await service.expireUnpaid(NOW);
      expect((await reload(o._id))?.status).toBe('expired');
      const restocks = adjustStock.mock.calls.length;

      const event = {
        type: 'payment.captured' as const,
        orderId: o.payment.gatewayOrderId,
        paymentId: 'pay_late_1',
        amountPaise: 15000,
        at: NOW,
      };
      await payments.handle(event as never);
      const after = (await reload(o._id))!;
      expect(after.status).toBe('expired');
      expect(after.payment.paymentId).toBe('pay_late_1');
      expect(after.payment.status).toBe('refunded');
      expect(providerRefund).toHaveBeenCalledTimes(1);

      // The same webhook again: nothing more is refunded and the stock is not given back twice.
      await payments.handle(event as never);
      expect(providerRefund).toHaveBeenCalledTimes(1);
      expect(adjustStock.mock.calls.length).toBe(restocks);
      expect((await reload(o._id))?.status).toBe('expired');
    });

    it('is refunded too when the shop did not answer and the order expired', async () => {
      const o = await order('placed', { madeMinutesAgo: 60, paidMinutesAgo: 30 });
      await service.expireUnanswered(NOW);
      expect(providerRefund).toHaveBeenCalledTimes(1);
      // A repeat of the original capture is the same payment: nothing changes.
      await payments.handle({
        type: 'payment.captured',
        orderId: o.payment.gatewayOrderId,
        paymentId: o.payment.paymentId,
        amountPaise: 15000,
      } as never);
      expect(providerRefund).toHaveBeenCalledTimes(1);
      expect((await reload(o._id))?.status).toBe('expired');
    });
  });

  describe('wiring', () => {
    it('has indexes for both queries', () => {
      const keys = PharmacyOrderSchema.indexes().map(([k]) => JSON.stringify(k));
      expect(keys).toContain('{"status":1,"createdAt":1}');
      expect(keys).toContain('{"status":1,"payment.paidAt":1}');
    });

    it('registers both jobs on the runner, every minute', () => {
      const every = jest.fn();
      const jobs = new PharmacyExpiryJobs({ every } as never, service);
      jobs.onModuleInit();
      expect(every.mock.calls.map((c) => [c[0], c[1]])).toEqual([
        ['pharmacy-expire-unanswered', 60_000],
        ['pharmacy-expire-unpaid', 60_000],
      ]);
    });

    it('a job run calls the matching expiry method', async () => {
      const every = jest.fn();
      const spyA = jest
        .spyOn(service, 'expireUnanswered')
        .mockResolvedValue({ expired: 0, skipped: 0, failed: 0 });
      const spyB = jest
        .spyOn(service, 'expireUnpaid')
        .mockResolvedValue({ expired: 0, skipped: 0, failed: 0 });
      new PharmacyExpiryJobs({ every } as never, service).onModuleInit();
      await every.mock.calls[0]![2]();
      await every.mock.calls[1]![2]();
      expect(spyA).toHaveBeenCalledTimes(1);
      expect(spyB).toHaveBeenCalledTimes(1);
    });
  });
});
