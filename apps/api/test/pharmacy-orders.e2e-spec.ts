import { CreatePharmacyOrderResponseSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

/** Checkout over HTTP (PH-43): the real database, the real stock update, the demo payment provider. */
describe('pharmacy checkout', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const unit = new Types.ObjectId();
  const common = new Types.ObjectId();
  const last = new Types.ObjectId();
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  const ADDR = '/api/v1/me/addresses';

  const product = (_id: Types.ObjectId, name: string, stock: number) => ({
    _id,
    unitId: unit,
    name,
    form: 'tablet',
    mrpPaise: 5000,
    pricePaise: 4000,
    gstPercent: 12,
    stock,
    lowStockAt: 2,
    images: [],
    batches: [],
    prescriptionRequired: false,
    active: true,
    isDemo: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const stockOf = async (id: Types.ObjectId) =>
    (await db.collection('pharmacyProducts').findOne({ _id: id }))?.['stock'];

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.collection('pharmacyShops').insertOne({
      unitId: unit,
      slug: 'checkout-shop',
      name: 'Checkout Shop',
      phone: '+919876543210',
      addressLine: '12 Market Road',
      city: 'Checkville',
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
      // The schema default is on. This shop opts out, so the cash request below stays a 400 and
      // does not take stock or use up the idempotency key.
      codEnabled: false,
      commissionPercent: 10,
      isOpen: true,
      isListed: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db
      .collection('pharmacyProducts')
      .insertMany([product(common, 'Common item', 10), product(last, 'Last item', 1)]);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const addToCart = (auth: string, id: Types.ObjectId, qty = 1) =>
    http()
      .post(`${CART}/items`)
      .set('Authorization', auth)
      .send({ productId: id.toHexString(), qty })
      .expect(201);

  it('needs a signed-in patient and an Idempotency-Key', async () => {
    await http().post(ORDERS).send({}).expect(401);
    const s = await login(app);
    await http()
      .post(ORDERS)
      .set('Authorization', s.auth)
      .send({ fulfilment: 'pickup', phone: '+919876543210', expectedTotalPaise: 1 })
      .expect(400);
  });

  it('places an order: pending payment, stock taken, cart cleared, the same key gives the same order', async () => {
    const s = await login(app);
    const address = (
      await http()
        .post(ADDR)
        .set('Authorization', s.auth)
        .send({
          label: 'Home',
          name: 'Asha Rao',
          phone: '+919876543210',
          line1: '12 Lake Road',
          city: 'Checkville',
          state: 'UP',
          pincode: '226001',
        })
        .expect(201)
    ).body as { id: string };
    await addToCart(s.auth, common, 2);
    const send = (extra: Record<string, unknown> = {}, key = 'e2e-checkout-0001') =>
      http()
        .post(ORDERS)
        .set('Authorization', s.auth)
        .set('Idempotency-Key', key)
        .send({
          fulfilment: 'delivery',
          addressId: address.id,
          phone: '+919876543210',
          expectedTotalPaise: 11000,
          ...extra,
        });

    await send({ paymentMethod: 'cod' }).expect(400);
    const wrong = await send({ expectedTotalPaise: 9999 }, 'e2e-checkout-0002').expect(409);
    expect((wrong.body as { error: { code: string } }).error.code).toBe('PRICE_CHANGED');
    expect(await stockOf(common)).toBe(10);

    const first = CreatePharmacyOrderResponseSchema.parse((await send().expect(201)).body);
    expect(first.order).toMatchObject({ status: 'payment_pending', deliveryOtp: null });
    expect(first.order.bill.totalPaise).toBe(11000);
    expect(first.payment!.amount).toBe(11000);
    expect(await stockOf(common)).toBe(8);
    const cart = (await http().get(CART).set('Authorization', s.auth).expect(200)).body as {
      lines: unknown[];
    };
    expect(cart.lines).toEqual([]);

    const again = CreatePharmacyOrderResponseSchema.parse((await send().expect(201)).body);
    expect(again.order.id).toBe(first.order.id);
    expect(await stockOf(common)).toBe(8);
    expect(await db.collection('pharmacyOrders').countDocuments({})).toBe(1);
    const stored = await db.collection('pharmacyOrders').findOne({});
    expect(stored?.['deliveryOtpHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(first)).not.toContain(String(stored?.['deliveryOtpHash']));
  });

  it('lets exactly one of two patients buy the last unit, with the real database', async () => {
    const a = await login(app);
    const b = await login(app);
    await addToCart(a.auth, last);
    await addToCart(b.auth, last);
    const buy = (auth: string, key: string) =>
      http()
        .post(ORDERS)
        .set('Authorization', auth)
        .set('Idempotency-Key', key)
        .send({ fulfilment: 'pickup', phone: '+919876543210', expectedTotalPaise: 4000 });
    const [ra, rb] = await Promise.all([
      buy(a.auth, 'e2e-race-a-0001'),
      buy(b.auth, 'e2e-race-b-0001'),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([201, 409]);
    const loser = ra.status === 409 ? ra : rb;
    expect((loser.body as { error: { code: string } }).error.code).toBe('OUT_OF_STOCK');
    expect(await stockOf(last)).toBe(0);
  });
});
