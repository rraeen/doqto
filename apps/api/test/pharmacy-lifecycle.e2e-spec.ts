import {
  CreatePharmacyOrderResponseSchema,
  PharmacyAdminOrderSchema,
  PharmacyOrderSchema,
  PharmacyRevenueSchema,
  PharmacySettlementResultSchema,
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { PAYMENT_PROVIDER, PAYMENT_WEBHOOKS, type PaymentWebhooks } from '../src/integrations';
import { DemoPaymentProvider } from '../src/integrations/payment/demo-payment.provider';
import { PharmacyExpiryService } from '../src/pharmacy/pharmacy-expiry.service';
import { createTestApp } from './app';
import { login } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.92.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

type Patient = Awaited<ReturnType<typeof login>> & { addressId: string };

/** The whole pharmacy order life over HTTP with the real routes and database (PH-92). */
describe('pharmacy lifecycle: happy path and failure paths', () => {
  let app: INestApplication;
  let db: Connection;
  let provider: DemoPaymentProvider;
  let webhooks: PaymentWebhooks;
  let expiry: PharmacyExpiryService;
  let adminJar: string[];
  let ownerJar: string[];
  let unitId: string;
  let unitOid: Types.ObjectId;
  let keySeq = 0;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  const P = '/api/v1/platform/pharmacy-orders';
  const D = '/api/v1/platform/pharmacy-disputes';
  const shopBase = () => `/api/v1/console/workspaces/${unitId}/pharmacy`;
  const shopUrl = (tail: string) => `${shopBase()}/orders${tail}`;

  async function account(name: string, admin = false) {
    const identifier = nextEmail('life');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    }
    return cookieJar(
      await post('console/auth/login', { identifier, password: PASSWORD }).expect(200),
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    provider = app.get<DemoPaymentProvider>(PAYMENT_PROVIDER);
    webhooks = app.get<PaymentWebhooks>(PAYMENT_WEBHOOKS);
    expiry = app.get(PharmacyExpiryService);
    adminJar = await account('Admin Person', true);
    ownerJar = await account('Shop Owner');
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({
        applications: [
          {
            kind: 'pharmacy',
            profile: {
              storeName: 'Lifecycle Pharmacy',
              ownerName: 'R Sharma',
              city: 'Lifeville',
              address: '12 Civil Lines, Lifeville 226001',
              drugLicenceNumber: 'UP-DL-9292',
              drugLicenceValidUntil: '2030-12-31',
              pharmacistName: 'A Sharma',
              pharmacistRegistrationNumber: 'PH-929',
              gstNumber: '09ABCDE1234F1Z5',
              homeDelivery: true,
            },
          },
        ],
      })
      .expect(201);
    unitId = String((await db.collection('units').findOne({ name: 'Lifecycle Pharmacy' }))!._id);
    unitOid = new Types.ObjectId(unitId);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    // Published: open, listed, serving the pincode, commission 0 percent.
    await db.collection('pharmacyShops').updateOne(
      { unitId: unitOid },
      {
        $set: {
          isOpen: true,
          isListed: true,
          pickupEnabled: true,
          phone: '+919876543210',
          commissionPercent: 0,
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
        },
      },
    );
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  /** The shop adds a product with an opening stock through the console route. */
  async function product(stock: number, opts: { price?: number; rx?: boolean } = {}) {
    const price = opts.price ?? 4000;
    const res = await http()
      .post(`${shopBase()}/products`)
      .set('Cookie', ownerJar)
      .send({
        name: `Life item ${++seq}`,
        form: 'tablet',
        mrpPaise: price + 1000,
        pricePaise: price,
        gstPercent: 12,
        stock,
        prescriptionRequired: opts.rx ?? false,
      })
      .expect(201);
    return new Types.ObjectId((res.body as { id: string }).id);
  }
  const stockOf = async (id: Types.ObjectId) =>
    (await db.collection('pharmacyProducts').findOne({ _id: id }))?.['stock'] as number;
  const stored = (id: string) =>
    db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });
  const ledger = (id: string) =>
    db
      .collection('pharmacyLedger')
      .find({ orderId: new Types.ObjectId(id) })
      .toArray();
  const ledgerSum = async (id: string, types?: string[]) =>
    (await ledger(id))
      .filter((e) => !types || types.includes(e['type'] as string))
      .reduce((n, e) => n + (e['amountPaise'] as number), 0);

  async function patientWithAddress(): Promise<Patient> {
    const s = await login(app);
    const addressId = (
      (
        await http()
          .post('/api/v1/me/addresses')
          .set('Authorization', s.auth)
          .send({
            label: 'Home',
            name: 'Asha Rao',
            phone: '+919876543210',
            line1: '12 Lake Road',
            city: 'Lifeville',
            state: 'UP',
            pincode: '226001',
          })
          .expect(201)
      ).body as { id: string }
    ).id;
    return Object.assign(s, { addressId });
  }
  const addToCart = (p: Patient, id: Types.ObjectId, qty = 1) =>
    http()
      .post(`${CART}/items`)
      .set('Authorization', p.auth)
      .send({ productId: id.toHexString(), qty });
  const checkout = (p: Patient, total: number, fulfilment: 'delivery' | 'pickup' = 'delivery') => {
    keySeq += 1;
    return http()
      .post(ORDERS)
      .set('Authorization', p.auth)
      .set('Idempotency-Key', `life-key-${keySeq}-${Date.now()}`)
      .send({
        fulfilment,
        ...(fulfilment === 'delivery' ? { addressId: p.addressId } : {}),
        phone: '+919876543210',
        expectedTotalPaise: total,
      });
  };
  /** Cart, checkout, return the order and its gateway order id (payment still pending). */
  async function place(p: Patient, lines: [Types.ObjectId, number][], total: number) {
    for (const [id, qty] of lines) await addToCart(p, id, qty).expect(201);
    const res = CreatePharmacyOrderResponseSchema.parse(
      (await checkout(p, total).expect(201)).body,
    );
    return { order: res.order, gatewayOrderId: res.payment!.orderId };
  }
  const payDemo = (p: Patient, id: string) =>
    http().post(`${ORDERS}/${id}/pay/demo`).set('Authorization', p.auth).expect(200);
  const shopStep = (id: string, step: string, body: object = {}) =>
    http()
      .post(shopUrl(`/${id}/${step}`))
      .set('Cookie', ownerJar)
      .send(body);
  const mine = async (p: Patient, id: string) =>
    PharmacyOrderSchema.parse(
      (await http().get(`${ORDERS}/${id}`).set('Authorization', p.auth).expect(200)).body,
    );
  const otpOf = async (p: Patient, id: string) =>
    (
      (await http().get(`${ORDERS}/${id}`).set('Authorization', p.auth).expect(200)).body as {
        deliveryOtp: string | null;
      }
    ).deliveryOtp!;
  async function toDispatched(p: Patient, id: string) {
    await payDemo(p, id);
    for (const step of ['accept', 'pack', 'dispatch']) await shopStep(id, step).expect(200);
  }
  async function toOutForDelivery(p: Patient, id: string) {
    await toDispatched(p, id);
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    return otpOf(p, id);
  }
  const deliver = (id: string, otp: string) =>
    http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp });
  const wrongOtp = (right: string) => (right === '000000' ? '111111' : '000000');
  const notifRows = (p: Patient, number: string) =>
    db
      .collection('notifications')
      .find({ userId: new Types.ObjectId(p.user.id), channel: { $ne: 'webpush' } })
      .toArray()
      .then((rows) => rows.filter((r) => (r['params'] as string[]).includes(number)));
  const inbox = async (p: Patient) =>
    (
      (
        await http()
          .get('/api/v1/me/notifications?limit=50')
          .set('Authorization', p.auth)
          .expect(200)
      ).body as { items: { template: string; text: string }[] }
    ).items;

  it('happy path: publish, order, pay, accept, pack, dispatch, deliver with the OTP, then books balance', async () => {
    const item = await product(5);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 2]], 11000);
    expect(order.bill).toMatchObject({
      itemsPaise: 8000,
      deliveryFeePaise: 3000,
      totalPaise: 11000,
    });
    expect(order.status).toBe('payment_pending');
    expect(await stockOf(item)).toBe(3);

    await payDemo(p, order.id);
    for (const step of ['accept', 'pack', 'dispatch']) await shopStep(id(order), step).expect(200);
    expect(await otpOf(p, order.id)).toBeNull();
    const out = PharmacyAdminOrderSchema.parse(
      (await http().post(`${P}/${order.id}/out-for-delivery`).set('Cookie', adminJar).expect(200))
        .body,
    );
    const otp = await otpOf(p, order.id);
    expect(otp).toMatch(/^\d{6}$/);

    // Privacy: no OTP, hash or sealed copy in what the shop and the admin see.
    const shopBody = JSON.stringify(
      (
        await http()
          .get(shopUrl(`/${order.id}`))
          .set('Cookie', ownerJar)
          .expect(200)
      ).body,
    );
    const adminBody = JSON.stringify(
      (await http().get(`${P}/${order.id}`).set('Cookie', adminJar).expect(200)).body,
    );
    for (const body of [shopBody, adminBody, JSON.stringify(out)]) {
      expect(body).not.toContain(otp);
      expect(body).not.toMatch(/deliveryOtp|otpHash|Sealed|otpLockedAt/);
    }

    await deliver(order.id, otp).expect(200);
    const done = await mine(p, order.id);
    expect(done.status).toBe('delivered');
    expect(await stockOf(item)).toBe(3); // decremented once, at checkout only
    expect(await otpOf(p, order.id)).toBeNull();

    // Ledger: sale, delivery fee, commission at 0 percent, all eligible after delivery.
    const entries = await ledger(order.id);
    const by = (t: string) => entries.filter((e) => e['type'] === t);
    expect(by('sale').map((e) => e['amountPaise'])).toEqual([8000]);
    expect(by('delivery_fee').map((e) => e['amountPaise'])).toEqual([3000]);
    expect(by('commission').map((e) => Math.abs(e['amountPaise'] as number))).toEqual([0]);
    expect(by('refund')).toHaveLength(0);
    expect(entries.every((e) => e['eligibleAt'] instanceof Date)).toBe(true);

    // Invoice: the patient fetches it, it carries the next serial, and the tax math equals the bill.
    await http().get(`${ORDERS}/${order.id}/invoice`).set('Authorization', p.auth).expect(200);
    const inv = await db
      .collection('pharmacyInvoices')
      .findOne({ orderId: new Types.ObjectId(order.id) });
    expect(inv?.['seq']).toBe(1);
    expect(String(inv?.['number'])).toMatch(new RegExp('^PH/[A-Z0-9]{6}/2026-27/000001$'));
    const snap = inv?.['snapshot'] as {
      itemsPaise: number;
      taxablePaise: number;
      gstPaise: number;
      totalPaise: number;
      deliveryFeePaise: number;
    };
    expect(snap.gstPaise).toBe(done.bill.gstIncludedPaise);
    expect(snap.itemsPaise).toBe(done.bill.itemsPaise);
    expect(snap.taxablePaise + snap.gstPaise).toBe(done.bill.itemsPaise);
    expect(snap.totalPaise).toBe(done.bill.totalPaise);
    // A second delivered order gets the next consecutive number.
    const item2 = await product(2);
    const second = (await place(p, [[item2, 1]], 7000)).order;
    const otp2 = await toOutForDelivery(p, second.id);
    await deliver(second.id, otp2).expect(200);
    await http().get(`${ORDERS}/${second.id}/invoice`).set('Authorization', p.auth).expect(200);
    const inv2 = await db
      .collection('pharmacyInvoices')
      .findOne({ orderId: new Types.ObjectId(second.id) });
    expect(inv2?.['seq']).toBe(2);

    // Revenue equals the ledger sums of the two delivered orders.
    const today = istToday();
    const rev = PharmacyRevenueSchema.parse(
      (
        await http()
          .get(`${shopBase()}/revenue?from=${today}&to=${today}&granularity=day`)
          .set('Cookie', ownerJar)
          .expect(200)
      ).body,
    );
    const both = [order.id, second.id];
    const sum = async (types: string[]) => {
      let n = 0;
      for (const o of both) n += await ledgerSum(o, types);
      return n;
    };
    expect(rev.totals.orders).toBe(2);
    expect(rev.totals.deliveredSalesPaise).toBe(await sum(['sale']));
    expect(rev.totals.deliveryFeesPaise).toBe(await sum(['delivery_fee']));
    expect(rev.totals.commissionPaise).toBe(0);
    expect(rev.totals.netPaise).toBe(await sum(['sale', 'commission', 'refund']));
    expect(rev.payableNowPaise).toBe(rev.totals.netPaise);

    // Settlement statement for the period equals the ledger net, and nothing stays payable.
    const result = PharmacySettlementResultSchema.parse(
      (
        await http()
          .post('/api/v1/platform/pharmacy-settlements/generate')
          .set('Cookie', adminJar)
          .send({ unitId, periodTo: today })
          .expect(200)
      ).body,
    );
    expect(result.settlement).not.toBeNull();
    expect(result.settlement).toMatchObject({
      grossPaise: await sum(['sale']),
      commissionPaise: 0,
      refundsPaise: 0,
      orderCount: 2,
    });
    expect(result.settlement?.netPaise).toBe(await sum(['sale', 'commission', 'refund']));
    const after = PharmacyRevenueSchema.parse(
      (
        await http()
          .get(`${shopBase()}/revenue?from=${today}&to=${today}`)
          .set('Cookie', ownerJar)
          .expect(200)
      ).body,
    );
    expect(after.payableNowPaise).toBe(0);

    // The Demo inbox has the four updates, without medicine names or the code.
    const rows = (await inbox(p)).filter((n) => n.text.includes(done.number));
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const n of rows) {
      expect(n.text).not.toContain(otp);
      expect(n.text).not.toMatch(/Life item|Lake Road|9876543210|Asha/);
    }
  });

  it('shop rejects: stock returns, the patient is refunded in full, the ledger nets to 0', async () => {
    const item = await product(5);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    await payDemo(p, order.id);
    expect(await stockOf(item)).toBe(4);
    await shopStep(order.id, 'reject', { reason: 'Out of this medicine' }).expect(200);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('rejected');
    expect(doc?.['payment']).toMatchObject({ status: 'refunded', refundedPaise: 7000 });
    expect(await stockOf(item)).toBe(5);
    expect(await ledgerSum(order.id)).toBe(0);
    expect((await ledger(order.id)).every((e) => e['eligibleAt'] == null)).toBe(true);
  });

  it('an order the shop never answers expires: restocked and refunded', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    await payDemo(p, order.id);
    expect(await expiry.expireUnanswered(new Date())).toMatchObject({ expired: 0 });
    await expiry.expireUnanswered(new Date(Date.now() + 3 * 24 * 3_600_000));
    expect((await stored(order.id))?.['status']).toBe('expired');
    expect((await stored(order.id))?.['payment']).toMatchObject({ status: 'refunded' });
    expect(await stockOf(item)).toBe(3);
    expect(await ledgerSum(order.id)).toBe(0);
  });

  it('an unpaid order expires and restocks', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    expect(await stockOf(item)).toBe(2);
    await expiry.expireUnpaid(new Date(Date.now() + 3 * 24 * 3_600_000));
    expect((await stored(order.id))?.['status']).toBe('expired');
    expect(await stockOf(item)).toBe(3);
    expect(await ledger(order.id)).toHaveLength(0);
  });

  it('the patient cancels before packing: refunded, restocked, ledger nets to 0', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    await payDemo(p, order.id);
    await shopStep(order.id, 'accept').expect(200);
    const res = await http()
      .post(`${ORDERS}/${order.id}/cancel`)
      .set('Authorization', p.auth)
      .send({ reason: 'Changed my mind' })
      .expect(200);
    expect(PharmacyOrderSchema.parse(res.body).status).toBe('cancelled');
    expect((await stored(order.id))?.['payment']).toMatchObject({
      status: 'refunded',
      refundedPaise: 7000,
    });
    expect(await stockOf(item)).toBe(3);
    expect(await ledgerSum(order.id)).toBe(0);
  });

  it('partial fill accepted: partial refund, recalculated bill, the removed line restocked once', async () => {
    const a = await product(5, { price: 4000 });
    const b = await product(5, { price: 2000 });
    const p = await patientWithAddress();
    const { order } = await place(
      p,
      [
        [a, 1],
        [b, 2],
      ],
      11000,
    );
    await payDemo(p, order.id);
    await shopStep(order.id, 'accept').expect(200);
    await shopStep(order.id, 'unavailable', { productId: b.toHexString() }).expect(200);
    expect((await mine(p, order.id)).partialFill?.status).toBe('awaiting_patient');
    const accept = () =>
      http().post(`${ORDERS}/${order.id}/partial-fill/accept`).set('Authorization', p.auth);
    const done = PharmacyOrderSchema.parse((await accept().expect(200)).body);
    expect(done.bill).toMatchObject({ itemsPaise: 4000, deliveryFeePaise: 3000, totalPaise: 7000 });
    expect(await stockOf(a)).toBe(4);
    expect(await stockOf(b)).toBe(5);
    await accept().expect(409);
    expect(await stockOf(b)).toBe(5); // restocked once
    expect(await ledgerSum(order.id, ['refund'])).toBe(-4000);
    expect((await stored(order.id))?.['payment']).toMatchObject({ refundedPaise: 4000 });
  });

  it('partial fill declined: the whole order is cancelled and refunded', async () => {
    const a = await product(5, { price: 4000 });
    const b = await product(5, { price: 2000 });
    const p = await patientWithAddress();
    const { order } = await place(
      p,
      [
        [a, 1],
        [b, 2],
      ],
      11000,
    );
    await payDemo(p, order.id);
    await shopStep(order.id, 'accept').expect(200);
    await shopStep(order.id, 'unavailable', { productId: b.toHexString() }).expect(200);
    await http()
      .post(`${ORDERS}/${order.id}/partial-fill/decline`)
      .set('Authorization', p.auth)
      .expect(200);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('cancelled');
    expect(doc?.['payment']).toMatchObject({ status: 'refunded', refundedPaise: 11000 });
    expect(await stockOf(a)).toBe(5);
    expect(await stockOf(b)).toBe(5);
    expect(await ledgerSum(order.id)).toBe(0);
  });

  it('last-unit race: exactly one of two patients gets it, the other OUT_OF_STOCK, stock stays at 0', async () => {
    const last = await product(1);
    const a = await patientWithAddress();
    const b = await patientWithAddress();
    await addToCart(a, last).expect(201);
    await addToCart(b, last).expect(201);
    const [ra, rb] = await Promise.all([checkout(a, 7000), checkout(b, 7000)]);
    expect([ra.status, rb.status].sort()).toEqual([201, 409]);
    const loser = ra.status === 409 ? ra : rb;
    expect((loser.body as { error: { code: string } }).error.code).toBe('OUT_OF_STOCK');
    expect(await stockOf(last)).toBe(0);
    expect(await db.collection('pharmacyOrders').countDocuments({ 'items.productId': last })).toBe(
      1,
    );
  });

  it('webhook replay: one confirmation, one ledger sale, no repeated messages', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order, gatewayOrderId } = await place(p, [[item, 1]], 7000);
    const real = provider.simulatePayment({ orderId: gatewayOrderId, amountPaise: 7000 });
    await webhooks.process(real.webhook);
    const rows = (await notifRows(p, order.number)).length;
    const history = ((await stored(order.id))?.['statusHistory'] as unknown[]).length;
    const entries = (await ledger(order.id)).length;
    await webhooks.process(real.webhook);
    await webhooks.process(real.webhook);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('placed');
    expect((doc?.['statusHistory'] as unknown[]).length).toBe(history);
    expect((await ledger(order.id)).length).toBe(entries);
    expect((await ledger(order.id)).filter((e) => e['type'] === 'sale')).toHaveLength(1);
    expect((await notifRows(p, order.number)).length).toBe(rows);
  });

  it('a capture after the order expired is refunded once and never reopens the order', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order, gatewayOrderId } = await place(p, [[item, 1]], 7000);
    await expiry.expireUnpaid(new Date(Date.now() + 3 * 24 * 3_600_000));
    expect(await stockOf(item)).toBe(3);
    const real = provider.simulatePayment({ orderId: gatewayOrderId, amountPaise: 7000 });
    await webhooks.process(real.webhook);
    await webhooks.process(real.webhook);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('expired');
    const pay = doc?.['payment'] as { status: string; refundedPaise: number; refunds: unknown[] };
    expect(pay).toMatchObject({ status: 'refunded', refundedPaise: 7000 });
    expect(pay.refunds).toHaveLength(1);
    expect(await stockOf(item)).toBe(3);
    expect(await ledgerSum(order.id)).toBe(0);
  });

  it('five wrong codes lock delivery, an admin unlock lets the right code deliver', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    const otp = await toOutForDelivery(p, order.id);
    for (let n = 1; n < PHARMACY_DELIVERY_OTP_ATTEMPTS; n += 1) {
      await deliver(order.id, wrongOtp(otp)).expect(400);
    }
    const locked = await deliver(order.id, wrongOtp(otp)).expect(400);
    expect(locked.body).toMatchObject({ error: { code: 'OTP_LOCKED' } });
    const refused = await deliver(order.id, otp).expect(400);
    expect(refused.body).toMatchObject({ error: { code: 'OTP_LOCKED' } });
    await http()
      .post(`${P}/${order.id}/unlock-otp`)
      .set('Cookie', adminJar)
      .send({ reason: 'Patient confirmed by phone' })
      .expect(200);
    await deliver(order.id, otp).expect(200);
    expect((await stored(order.id))?.['status']).toBe('delivered');
  });

  it('pickup lifecycle: ready, code shown to the patient only, five wrong codes lock, picked up, eligible ledger, invoice (PH-102)', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    await addToCart(p, item).expect(201);
    const res = CreatePharmacyOrderResponseSchema.parse(
      (await checkout(p, 4000, 'pickup').expect(201)).body,
    );
    const order = res.order;
    expect(order.bill.deliveryFeePaise).toBe(0);
    await payDemo(p, order.id);
    // A pickup order is never dispatched.
    await shopStep(order.id, 'accept').expect(200);
    await shopStep(order.id, 'pack').expect(200);
    await shopStep(order.id, 'dispatch').expect(409);
    await shopStep(order.id, 'ready').expect(200);

    const raw = (await http().get(`${ORDERS}/${order.id}`).set('Authorization', p.auth).expect(200))
      .body as { status: string; pickupCode: string | null };
    expect(raw.status).toBe('ready_for_pickup');
    const code = raw.pickupCode!;
    expect(code).toMatch(/^\d{6}$/);
    const shopBody = JSON.stringify(
      (await http().get(shopUrl(`/${order.id}`)).set('Cookie', ownerJar).expect(200)).body,
    );
    const adminBody = JSON.stringify(
      (await http().get(`${P}/${order.id}`).set('Cookie', adminJar).expect(200)).body,
    );
    for (const body of [shopBody, adminBody]) {
      expect(body).not.toContain(code);
      expect(body).not.toMatch(/pickupCode|deliveryOtp|otpHash|Sealed/);
    }

    for (let n = 1; n < PHARMACY_DELIVERY_OTP_ATTEMPTS; n += 1) {
      await shopStep(order.id, 'picked-up', { code: wrongOtp(code) }).expect(400);
    }
    const locked = await shopStep(order.id, 'picked-up', { code: wrongOtp(code) }).expect(400);
    expect(locked.body).toMatchObject({ error: { code: 'OTP_LOCKED' } });
    await shopStep(order.id, 'picked-up', { code }).expect(400);
    await http()
      .post(`${P}/${order.id}/unlock-otp`)
      .set('Cookie', adminJar)
      .send({ reason: 'Patient confirmed by phone' })
      .expect(200);
    await shopStep(order.id, 'picked-up', { code }).expect(200);
    expect((await stored(order.id))?.['status']).toBe('picked_up');
    expect(
      ((await http().get(`${ORDERS}/${order.id}`).set('Authorization', p.auth)).body as {
        pickupCode: string | null;
      }).pickupCode,
    ).toBeNull();

    const entries = await ledger(order.id);
    expect(entries.filter((e) => e['type'] === 'delivery_fee')).toHaveLength(0);
    expect(entries.filter((e) => e['type'] === 'sale')).toHaveLength(1);
    expect(entries.every((e) => e['eligibleAt'] instanceof Date)).toBe(true);
    await http().get(`${ORDERS}/${order.id}/invoice`).set('Authorization', p.auth).expect(200);
    expect(
      await db.collection('pharmacyInvoices').countDocuments({ orderId: new Types.ObjectId(order.id) }),
    ).toBe(1);
  });

  it('dispute after delivery: admin partial refund, ledger and payment agree', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    const { order } = await place(p, [[item, 1]], 7000);
    await deliver(order.id, await toOutForDelivery(p, order.id)).expect(200);
    await http()
      .post(`${ORDERS}/${order.id}/report-problem`)
      .set('Authorization', p.auth)
      .send({ kind: 'missing_item', note: 'One strip was missing' })
      .expect(200);
    const dispute = await db
      .collection('pharmacyDisputes')
      .findOne({ orderId: new Types.ObjectId(order.id) });
    await http()
      .post(`${D}/${String(dispute!._id)}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'refunded', note: 'Strip missing, refunded', refundPaise: 1500 })
      .expect(200);
    const after = await mine(p, order.id);
    expect(after.payment).toMatchObject({ status: 'paid', refundedPaise: 1500 });
    expect(after.dispute).toMatchObject({ status: 'refunded' });
    expect(
      (await ledger(order.id)).filter((e) => e['type'] === 'refund').map((e) => e['amountPaise']),
    ).toEqual([-1500]);
    expect(JSON.stringify(dispute)).not.toMatch(/strip was missing/i);
  });

  it('COD lifecycle: place, deliver with OTP and exact cash, deposit, settlement after deposit, manual refund (PH-101)', async () => {
    const item = await product(5);
    const p = await patientWithAddress();
    await addToCart(p, item, 2).expect(201);
    keySeq += 1;
    const placed = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', p.auth)
          .set('Idempotency-Key', `life-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId: p.addressId,
            phone: '+919876543210',
            expectedTotalPaise: 11000,
            paymentMethod: 'cod',
          })
          .expect(201)
      ).body,
    );
    const order = placed.order;
    expect(placed.payment).toBeNull();
    expect(order).toMatchObject({
      status: 'placed',
      cod: { amountDuePaise: 11000, cashStatus: 'pending' },
    });
    expect(await stockOf(item)).toBe(3);
    expect(await ledger(order.id)).toHaveLength(0);

    const payable = async () =>
      PharmacyRevenueSchema.parse(
        (
          await http()
            .get(`${shopBase()}/revenue?from=${istToday()}&to=${istToday()}`)
            .set('Cookie', ownerJar)
            .expect(200)
        ).body,
      ).payableNowPaise;
    const payableBefore = await payable();

    // The shop sees that Doqto collects the cash; no staff ids anywhere a shop or patient can read.
    const shopBody = (
      await http()
        .get(shopUrl(`/${order.id}`))
        .set('Cookie', ownerJar)
        .expect(200)
    ).body as { cod: { amountDuePaise: number } };
    expect(shopBody.cod.amountDuePaise).toBe(11000);
    expect(JSON.stringify(shopBody)).not.toMatch(/collectedBy|depositId|deliveryStaffId/);
    for (const step of ['accept', 'pack', 'dispatch']) await shopStep(order.id, step).expect(200);
    await http().post(`${P}/${order.id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = await otpOf(p, order.id);

    // The cash must be recorded and exact before the order can be delivered.
    const cashless = await deliver(order.id, otp).expect(400);
    expect((cashless.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    await http()
      .post(`${P}/${order.id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp, cashCollectedPaise: 10000 })
      .expect(400);
    expect((await mine(p, order.id)).status).toBe('out_for_delivery');
    await http()
      .post(`${P}/${order.id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp, cashCollectedPaise: 11000 })
      .expect(200);
    const done = await mine(p, order.id);
    expect(done).toMatchObject({
      status: 'delivered',
      payment: { method: 'cod', status: 'paid' },
      cod: { cashStatus: 'collected', cashCollectedPaise: 11000 },
    });
    expect(JSON.stringify(done)).not.toMatch(/collectedBy|depositId|deliveryStaffId/);

    // Delivered: in the ledger, but not settlement-eligible until the cash is deposited.
    let entries = await ledger(order.id);
    expect(entries.filter((e) => e['type'] === 'sale').map((e) => e['amountPaise'])).toEqual([
      8000,
    ]);
    expect(entries.every((e) => e['eligibleAt'] === null)).toBe(true);
    expect(await payable()).toBe(payableBefore);

    // Reconcile: per staff member per day; a wrong amount is refused.
    const day = (
      await http()
        .get(`/api/v1/platform/pharmacy-cash?date=${istToday()}`)
        .set('Cookie', adminJar)
        .expect(200)
    ).body as {
      rows: {
        staffId: string;
        staffName: string;
        collectedPaise: number;
        outstandingPaise: number;
      }[];
    };
    const row = day.rows.find((r) => r.collectedPaise === 11000)!;
    expect(row).toMatchObject({ outstandingPaise: 11000 });
    expect(Object.keys(row)).not.toContain('email');
    const deposit = (amountPaise: number) =>
      http()
        .post('/api/v1/platform/pharmacy-cash/deposits')
        .set('Cookie', adminJar)
        .send({ staffId: row.staffId, date: istToday(), amountPaise, reference: 'RCPT-0001' });
    await deposit(5000).expect(400);
    const after = (await deposit(11000).expect(200)).body as {
      rows: { staffId: string; depositedPaise: number; outstandingPaise: number }[];
    };
    expect(after.rows.find((r) => r.staffId === row.staffId)).toMatchObject({
      depositedPaise: 11000,
      outstandingPaise: 0,
    });
    await deposit(11000).expect(404);
    expect((await mine(p, order.id)).cod).toMatchObject({ cashStatus: 'deposited' });
    entries = await ledger(order.id);
    expect(entries.every((e) => e['eligibleAt'] instanceof Date)).toBe(true);
    expect(await payable()).toBe(payableBefore + 8000);

    // The invoice says it was cash on delivery (the PDF is built from the order).
    await http().get(`${ORDERS}/${order.id}/invoice`).set('Authorization', p.auth).expect(200);

    // Manual refund of cash: capped at what was collected, ledger refund, audit-logged.
    const refund = (amountPaise: number) =>
      http()
        .post(`${P}/${order.id}/cod-refund`)
        .set('Cookie', adminJar)
        .send({ amountPaise, reason: 'Damaged item', reference: 'CASH-OUT-1' });
    await refund(11001).expect(400);
    await refund(2000).expect(200);
    expect(await ledgerSum(order.id, ['refund'])).toBe(-2000);
    expect(
      await db.collection('auditLogs').countDocuments({ action: 'pharmacy.order_cod_refund' }),
    ).toBe(1);
    expect(
      await db.collection('auditLogs').countDocuments({ action: 'pharmacy.cash_deposit' }),
    ).toBe(1);
    await refund(9001).expect(400);
  });

  it('COD cancelled before delivery: restocked, nothing refunded, nothing in the ledger (PH-101)', async () => {
    const item = await product(4);
    const p = await patientWithAddress();
    await addToCart(p, item, 1).expect(201);
    keySeq += 1;
    const res = await http()
      .post(ORDERS)
      .set('Authorization', p.auth)
      .set('Idempotency-Key', `life-key-${keySeq}-${Date.now()}`)
      .send({
        fulfilment: 'delivery',
        addressId: p.addressId,
        phone: '+919876543210',
        expectedTotalPaise: 7000,
        paymentMethod: 'cod',
      })
      .expect(201);
    const id = (res.body as { order: { id: string } }).order.id;
    expect(await stockOf(item)).toBe(3);
    await http()
      .post(`${ORDERS}/${id}/cancel`)
      .set('Authorization', p.auth)
      .send({ reason: 'Changed my mind' })
      .expect(200);
    expect(await stockOf(item)).toBe(4);
    expect(await ledger(id)).toHaveLength(0);
    expect((await stored(id))?.['payment']).toMatchObject({ status: 'pending', refundedPaise: 0 });
  });
  it('a changed price returns PRICE_CHANGED and charges nothing; COD for pickup is rejected', async () => {
    const item = await product(3);
    const p = await patientWithAddress();
    await addToCart(p, item).expect(201);
    const wrong = await checkout(p, 6000).expect(409);
    expect((wrong.body as { error: { code: string } }).error.code).toBe('PRICE_CHANGED');
    expect(await stockOf(item)).toBe(3);
    expect(
      await db
        .collection('pharmacyOrders')
        .countDocuments({ userId: new Types.ObjectId(p.user.id) }),
    ).toBe(0);
    keySeq += 1;
    await http()
      .post(ORDERS)
      .set('Authorization', p.auth)
      .set('Idempotency-Key', `life-key-${keySeq}-${Date.now()}`)
      .send({
        fulfilment: 'pickup',
        phone: '+919876543210',
        expectedTotalPaise: 4000,
        paymentMethod: 'cod',
      })
      .expect(400);
    expect(await stockOf(item)).toBe(3);
  });

  it('a prescription-only product cannot be added, nor checked out if it turns prescription-only', async () => {
    const rx = await product(3, { rx: true });
    const p = await patientWithAddress();
    const blocked = await addToCart(p, rx).expect(409);
    expect(JSON.stringify(blocked.body)).toContain('prescription_required');

    const item = await product(3);
    await addToCart(p, item).expect(201);
    await db
      .collection('pharmacyProducts')
      .updateOne({ _id: item }, { $set: { prescriptionRequired: true } });
    await checkout(p, 7000).expect(400);
    expect(await stockOf(item)).toBe(3);
    expect(
      await db
        .collection('pharmacyOrders')
        .countDocuments({ userId: new Types.ObjectId(p.user.id) }),
    ).toBe(0);
  });
});

function id(o: { id: string }): string {
  return o.id;
}
