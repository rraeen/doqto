import { CreatePharmacyOrderResponseSchema, PharmacyOrderSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { PAYMENT_PROVIDER, PAYMENT_WEBHOOKS, type PaymentWebhooks } from '../src/integrations';
import { DemoPaymentProvider } from '../src/integrations/payment/demo-payment.provider';
import { PharmacyOrdersService } from '../src/pharmacy/pharmacy-orders.service';
import { PharmacyPaymentsService } from '../src/pharmacy/pharmacy-payments.service';
import { PharmacyRefundService } from '../src/pharmacy/pharmacy-refund.service';
import { createTestApp } from './app';
import { login } from './helpers';

/** Paying for a pharmacy order (PH-44) with the demo provider and a real database. */
describe('pharmacy order payment', () => {
  let app: INestApplication;
  let db: Connection;
  let provider: DemoPaymentProvider;
  let webhooks: PaymentWebhooks;
  let orders: PharmacyOrdersService;
  let payments: PharmacyPaymentsService;
  let refunds: PharmacyRefundService;
  const http = () => request(app.getHttpServer());
  const unit = new Types.ObjectId();
  const item = new Types.ObjectId();
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  let n = 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    provider = app.get<DemoPaymentProvider>(PAYMENT_PROVIDER);
    webhooks = app.get<PaymentWebhooks>(PAYMENT_WEBHOOKS);
    orders = app.get(PharmacyOrdersService);
    payments = app.get(PharmacyPaymentsService);
    refunds = app.get(PharmacyRefundService);
    await db.collection('pharmacyShops').insertOne({
      unitId: unit,
      slug: 'pay-shop',
      name: 'Pay Shop',
      phone: '+919876543210',
      addressLine: '12 Market Road',
      city: 'Payville',
      state: 'UP',
      pincode: '226001',
      licence: { number: 'UP/1', documentUrl: null },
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
      pickupEnabled: true,
      commissionPercent: 10,
      isOpen: true,
      isListed: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.collection('pharmacyProducts').insertOne({
      _id: item,
      unitId: unit,
      name: 'Pay item',
      form: 'tablet',
      mrpPaise: 5000,
      pricePaise: 4000,
      gstPercent: 12,
      stock: 100,
      lowStockAt: 2,
      images: [],
      batches: [],
      prescriptionRequired: false,
      active: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const stock = async () =>
    (await db.collection('pharmacyProducts').findOne({ _id: item }))?.['stock'];
  const stored = async (id: string) =>
    db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });

  /** A new patient with a pickup order of one item (4000 paise) waiting for payment. */
  async function place() {
    const s = await login(app);
    await http()
      .post(`${CART}/items`)
      .set('Authorization', s.auth)
      .send({ productId: item.toHexString(), qty: 1 })
      .expect(201);
    n += 1;
    const res = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', s.auth)
          .set('Idempotency-Key', `pay-e2e-key-${n}-${Date.now()}`)
          .send({ fulfilment: 'pickup', phone: '+919876543210', expectedTotalPaise: 4000 })
          .expect(201)
      ).body,
    );
    return { s, order: res.order, gatewayOrderId: res.payment!.orderId };
  }
  const capture = (gatewayOrderId: string, amountPaise = 4000) =>
    provider.simulatePayment({ orderId: gatewayOrderId, amountPaise });

  it('needs sign-in, and another patient gets 404 on every payment route', async () => {
    const { s, order, gatewayOrderId } = await place();
    const id = order.id;
    await http().post(`${ORDERS}/${id}/pay/demo`).expect(401);
    await http().post(`${ORDERS}/${id}/pay/verify`).send({}).expect(401);
    await http().post(`${ORDERS}/${id}/pay/retry`).expect(401);
    const other = await login(app);
    const { checkout } = capture(gatewayOrderId);
    await http().post(`${ORDERS}/${id}/pay/demo`).set('Authorization', other.auth).expect(404);
    await http()
      .post(`${ORDERS}/${id}/pay/verify`)
      .set('Authorization', other.auth)
      .send({
        razorpayOrderId: checkout.orderId,
        razorpayPaymentId: checkout.paymentId,
        razorpaySignature: checkout.signature,
      })
      .expect(404);
    await http().post(`${ORDERS}/${id}/pay/retry`).set('Authorization', other.auth).expect(404);
    expect((await stored(id))?.['status']).toBe('payment_pending');
    expect(s.auth).toBeTruthy();
  });

  it('the demo button pays through the webhook path, and pressing it again changes nothing', async () => {
    const { s, order } = await place();
    const paid = PharmacyOrderSchema.parse(
      (await http().post(`${ORDERS}/${order.id}/pay/demo`).set('Authorization', s.auth).expect(200))
        .body,
    );
    expect(paid).toMatchObject({ status: 'placed', payment: { status: 'paid' }, canCancel: true });
    expect(paid.statusHistory.map((h) => h.status)).toEqual(['payment_pending', 'placed']);
    const again = PharmacyOrderSchema.parse(
      (await http().post(`${ORDERS}/${order.id}/pay/demo`).set('Authorization', s.auth).expect(200))
        .body,
    );
    expect(again.statusHistory).toHaveLength(2);
  });

  it('verify checks the signature, confirms once, and a repeat is the same answer', async () => {
    const { s, order, gatewayOrderId } = await place();
    const { checkout } = capture(gatewayOrderId);
    const body = {
      razorpayOrderId: checkout.orderId,
      razorpayPaymentId: checkout.paymentId,
      razorpaySignature: checkout.signature,
    };
    await http()
      .post(`${ORDERS}/${order.id}/pay/verify`)
      .set('Authorization', s.auth)
      .send({ ...body, razorpaySignature: 'a'.repeat(64) })
      .expect(400);
    await http()
      .post(`${ORDERS}/${order.id}/pay/verify`)
      .set('Authorization', s.auth)
      .send({ ...body, razorpayOrderId: 'demo_order_other' })
      .expect(404);
    expect((await stored(order.id))?.['status']).toBe('payment_pending');

    const ok = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${order.id}/pay/verify`)
          .set('Authorization', s.auth)
          .send(body)
          .expect(200)
      ).body,
    );
    expect(ok.status).toBe('placed');
    const again = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${order.id}/pay/verify`)
          .set('Authorization', s.auth)
          .send(body)
          .expect(200)
      ).body,
    );
    expect(again.statusHistory).toHaveLength(2);
    expect((await stored(order.id))?.['payment']).toMatchObject({ paymentId: checkout.paymentId });
  });

  it('the webhook confirms once, ignores replays, unknown orders and wrong amounts', async () => {
    const { order, gatewayOrderId } = await place();
    // Wrong amount: never confirms.
    await webhooks.process(capture(gatewayOrderId, 1234).webhook);
    expect((await stored(order.id))?.['status']).toBe('payment_pending');
    // An order id nobody knows.
    await webhooks.process(capture('demo_order_unknown').webhook);

    const real = capture(gatewayOrderId);
    await webhooks.process(real.webhook);
    await webhooks.process(real.webhook);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('placed');
    expect((doc?.['statusHistory'] as unknown[]).length).toBe(2);
  });

  it('a failed payment leaves the order waiting, and retry makes a new gateway order the old id still maps to', async () => {
    const { s, order, gatewayOrderId } = await place();
    await payments.handle({
      type: 'payment.failed',
      eventId: 'evt_fail_1',
      orderId: gatewayOrderId,
      paymentId: 'pay_failed_1',
      at: new Date(),
    });
    expect(await stored(order.id)).toMatchObject({
      status: 'payment_pending',
      payment: { status: 'failed' },
    });

    const retried = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${order.id}/pay/retry`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(retried.payment!.orderId).not.toBe(gatewayOrderId);
    expect(retried.order.payment.status).toBe('pending');
    // Retrying again while the new attempt is open gives the same gateway order.
    const same = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${order.id}/pay/retry`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(same.payment!.orderId).toBe(retried.payment!.orderId);

    // The patient pays the first attempt after all: still this order.
    await webhooks.process(capture(gatewayOrderId).webhook);
    expect((await stored(order.id))?.['status']).toBe('placed');
  });

  it('refuses a retry once paid, or after the payment window', async () => {
    const paid = await place();
    await http()
      .post(`${ORDERS}/${paid.order.id}/pay/demo`)
      .set('Authorization', paid.s.auth)
      .expect(200);
    await http()
      .post(`${ORDERS}/${paid.order.id}/pay/retry`)
      .set('Authorization', paid.s.auth)
      .expect(409);

    const late = await place();
    await db
      .collection('pharmacyOrders')
      .updateOne(
        { _id: new Types.ObjectId(late.order.id) },
        { $set: { createdAt: new Date(Date.now() - 3 * 3600_000) } },
      );
    await http()
      .post(`${ORDERS}/${late.order.id}/pay/retry`)
      .set('Authorization', late.s.auth)
      .expect(409);
  });

  it('refunds a payment that arrives after the order expired, once, and never reopens the order', async () => {
    const before = await stock();
    const { order, gatewayOrderId } = await place();
    expect(await stock()).toBe((before as number) - 1);
    await orders.release(await orders.byId(order.id), 'expired', 'system', 'Not paid in time');
    expect(await stock()).toBe(before);

    const real = capture(gatewayOrderId);
    await webhooks.process(real.webhook);
    await webhooks.process(real.webhook);
    const doc = await stored(order.id);
    expect(doc?.['status']).toBe('expired');
    const pay = doc?.['payment'] as {
      status: string;
      refundedPaise: number;
      refunds: { status: string }[];
    };
    expect(pay.status).toBe('refunded');
    expect(pay.refundedPaise).toBe(4000);
    expect(pay.refunds).toHaveLength(1);
    expect(await stock()).toBe(before);
  });

  it('refunds a paid order that the shop rejects, restocks, and a second release is refused', async () => {
    const before = await stock();
    const { s, order } = await place();
    await http().post(`${ORDERS}/${order.id}/pay/demo`).set('Authorization', s.auth).expect(200);
    const rejected = await orders.release(
      await orders.byId(order.id),
      'rejected',
      'shop',
      'Not available',
    );
    expect(rejected.status).toBe('rejected');
    const doc = await stored(order.id);
    expect(doc?.['payment']).toMatchObject({ status: 'refunded', refundedPaise: 4000 });
    expect(await stock()).toBe(before);
    await expect(
      orders.release(await orders.byId(order.id), 'cancelled', 'patient'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('keeps refunds idempotent per key, capped at what was paid, and supports partial amounts', async () => {
    const { s, order } = await place();
    await expect(
      refunds.refund({ _id: new Types.ObjectId(order.id) }, { reason: 'x' }),
    ).rejects.toMatchObject({ status: 409 });
    await http().post(`${ORDERS}/${order.id}/pay/demo`).set('Authorization', s.auth).expect(200);
    const ref = { _id: new Types.ObjectId(order.id) };

    const first = await refunds.refund(ref, {
      reason: 'one item',
      amountPaise: 1500,
      key: 'item-1',
    });
    expect(first).toMatchObject({ status: 'processed', amountPaise: 1500 });
    const repeat = await refunds.refund(ref, {
      reason: 'one item',
      amountPaise: 1500,
      key: 'item-1',
    });
    expect(repeat?.refundId).toBe(first?.refundId);
    let doc = await stored(order.id);
    expect((doc?.['payment'] as { refunds: unknown[] }).refunds).toHaveLength(1);
    expect(doc?.['payment']).toMatchObject({
      refundedPaise: 1500,
      refundRequestedPaise: 1500,
      status: 'paid',
    });

    // More than what is left is refused; so is a refund of nothing.
    await expect(
      refunds.refund(ref, { reason: 'too much', amountPaise: 2501, key: 'big' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      refunds.refund(ref, { reason: 'zero', amountPaise: 0, key: 'zero' }),
    ).rejects.toMatchObject({ status: 409 });

    // Two whole refunds at once: one reserves, the other sees it.
    const [a, b] = await Promise.all([
      refunds.refund(ref, { reason: 'rest' }),
      refunds.refund(ref, { reason: 'rest' }),
    ]);
    expect(a?.refundId).toBe(b?.refundId);
    doc = await stored(order.id);
    expect(doc?.['payment']).toMatchObject({
      refundedPaise: 4000,
      refundRequestedPaise: 4000,
      status: 'refunded',
    });
    expect((doc?.['payment'] as { refunds: unknown[] }).refunds).toHaveLength(2);
    await expect(
      refunds.refund(ref, { reason: 'again', amountPaise: 1, key: 'more' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('reconcile fixes orders whose capture never reached us, once', async () => {
    const { order, gatewayOrderId } = await place();
    const lost = capture(gatewayOrderId);
    const captures = [
      { orderId: lost.checkout.orderId, paymentId: lost.checkout.paymentId, amountPaise: 4000 },
      { orderId: 'demo_order_nobody', paymentId: 'pay_x', amountPaise: 4000 },
      { orderId: gatewayOrderId, paymentId: 'pay_wrong_amount', amountPaise: 1 },
    ];
    expect(await payments.reconcile(captures)).toEqual({ fixed: 1, refunded: 0, ignored: 2 });
    expect((await stored(order.id))?.['status']).toBe('placed');
    expect(await payments.reconcile(captures)).toEqual({ fixed: 0, refunded: 0, ignored: 3 });
  });

  it('a saved payment window applies to new orders only (AD-06)', async () => {
    const before = await place();
    await db.collection('platformSettings').insertOne({ key: 'platform', pharmacyPaymentWindowMinutes: 30 });
    try {
      const after = await place();
      expect(after.order.payment.windowMinutes).toBe(30);
      expect(before.order.payment.windowMinutes).toBeUndefined();
      expect((await stored(before.order.id))?.['payment'].windowMinutes).toBeUndefined();
      const old = new Date(Date.now() - 20 * 60_000);
      for (const o of [before, after]) {
        await db
          .collection('pharmacyOrders')
          .updateOne({ _id: new Types.ObjectId(o.order.id) }, { $set: { createdAt: old } });
      }
      await http().post(`${ORDERS}/${before.order.id}/pay/retry`).set('Authorization', before.s.auth).expect(409);
      await http().post(`${ORDERS}/${after.order.id}/pay/retry`).set('Authorization', after.s.auth).expect(200);
    } finally {
      await db.collection('platformSettings').deleteMany({});
    }
  });
});
