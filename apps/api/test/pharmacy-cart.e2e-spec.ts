import { PharmacyCartConflictDetailsSchema, PharmacyCartSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

/** The pharmacy cart over HTTP (PH-33): sign-in, privacy, answer shapes, the shop conflict. */
describe('pharmacy cart', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const unitA = new Types.ObjectId();
  const unitB = new Types.ObjectId();
  const pA = new Types.ObjectId();
  const pB = new Types.ObjectId();
  const CART = '/api/v1/me/pharmacy-cart';

  const shop = (unitId: Types.ObjectId, slug: string) => ({
    unitId,
    slug,
    name: `Shop ${slug}`,
    phone: '+919876543210',
    addressLine: '12 Market Road',
    city: 'Cartville',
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
  const product = (_id: Types.ObjectId, unitId: Types.ObjectId, name: string) => ({
    _id,
    unitId,
    name,
    form: 'tablet',
    mrpPaise: 5000,
    pricePaise: 4000,
    gstPercent: 12,
    stock: 10,
    lowStockAt: 2,
    images: [],
    batches: [],
    prescriptionRequired: false,
    active: true,
    isDemo: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.collection('pharmacyShops').insertMany([shop(unitA, 'cart-a'), shop(unitB, 'cart-b')]);
    await db
      .collection('pharmacyProducts')
      .insertMany([product(pA, unitA, 'Cart A item'), product(pB, unitB, 'Cart B item')]);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('needs a signed-in patient on every route', async () => {
    const pid = pA.toHexString();
    await http().get(CART).expect(401);
    await http().put(CART).send({ shopSlug: 'cart-a', items: [] }).expect(401);
    await http().delete(CART).expect(401);
    await http().post(`${CART}/items`).send({ productId: pid }).expect(401);
    await http().patch(`${CART}/items/${pid}`).send({ qty: 2 }).expect(401);
    await http().delete(`${CART}/items/${pid}`).expect(401);
  });

  it('adds, reads and removes; every answer is a PharmacyCart', async () => {
    const s = await login(app);
    const empty = PharmacyCartSchema.parse(
      (await http().get(CART).set('Authorization', s.auth).expect(200)).body,
    );
    expect(empty.lines).toEqual([]);

    const added = PharmacyCartSchema.parse(
      (
        await http()
          .post(`${CART}/items`)
          .set('Authorization', s.auth)
          .send({ productId: pA.toHexString(), qty: 2 })
          .expect(201)
      ).body,
    );
    expect(added.shop?.slug).toBe('cart-a');
    expect(added.bill).toMatchObject({
      itemsPaise: 8000,
      deliveryFeePaise: 3000,
      totalPaise: 11000,
    });

    const changed = PharmacyCartSchema.parse(
      (
        await http()
          .patch(`${CART}/items/${pA.toHexString()}`)
          .set('Authorization', s.auth)
          .send({ qty: 3 })
          .expect(200)
      ).body,
    );
    expect(changed.itemCount).toBe(3);

    const pickup = PharmacyCartSchema.parse(
      (await http().get(`${CART}?fulfilment=pickup`).set('Authorization', s.auth).expect(200)).body,
    );
    expect(pickup.bill.deliveryFeePaise).toBe(0);
    await http().get(`${CART}?fulfilment=drone`).set('Authorization', s.auth).expect(400);

    const removed = PharmacyCartSchema.parse(
      (
        await http()
          .delete(`${CART}/items/${pA.toHexString()}`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(removed.lines).toEqual([]);
    await http().delete(CART).set('Authorization', s.auth).expect(200);
  });

  it('answers a second shop with a CONFLICT the client can resolve with replace', async () => {
    const s = await login(app);
    await http()
      .post(`${CART}/items`)
      .set('Authorization', s.auth)
      .send({ productId: pA.toHexString() })
      .expect(201);
    const res = await http()
      .post(`${CART}/items`)
      .set('Authorization', s.auth)
      .send({ productId: pB.toHexString() })
      .expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(PharmacyCartConflictDetailsSchema.parse(res.body.error.details)).toMatchObject({
      reason: 'different_shop',
      currentShop: { slug: 'cart-a' },
      requestedShop: { slug: 'cart-b' },
      currentItemCount: 1,
    });
    const replaced = PharmacyCartSchema.parse(
      (
        await http()
          .post(`${CART}/items`)
          .set('Authorization', s.auth)
          .send({ productId: pB.toHexString(), replace: true })
          .expect(201)
      ).body,
    );
    expect(replaced.shop?.slug).toBe('cart-b');
  });

  it('carts are private to each patient', async () => {
    const one = await login(app);
    const two = await login(app);
    await http()
      .post(`${CART}/items`)
      .set('Authorization', one.auth)
      .send({ productId: pA.toHexString() })
      .expect(201);
    const theirs = PharmacyCartSchema.parse(
      (await http().get(CART).set('Authorization', two.auth).expect(200)).body,
    );
    expect(theirs.lines).toEqual([]);
    await http().delete(CART).set('Authorization', two.auth).expect(200);
    const mine = PharmacyCartSchema.parse(
      (await http().get(CART).set('Authorization', one.auth).expect(200)).body,
    );
    expect(mine.lines).toHaveLength(1);
  });

  it('never carries prices stored in the cart or any internal field', async () => {
    const s = await login(app);
    const res = await http()
      .post(`${CART}/items`)
      .set('Authorization', s.auth)
      .send({ productId: pA.toHexString() })
      .expect(201);
    const json = JSON.stringify(res.body);
    for (const key of ['unitId', 'isDemo', 'isListed', 'commission', 'userId', '_id']) {
      expect(json).not.toContain(key);
    }
  });
});
