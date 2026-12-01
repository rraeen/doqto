import {
  CreatePharmacyOrderResponseSchema,
  PHARMACY_ROLE_PERMISSIONS,
  PharmacyOrderPageSchema,
  PharmacyOrderSchema,
  PharmacyShopOrderPageSchema,
  PharmacyShopOrderSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.55.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

const form = (storeName: string) => ({
  storeName,
  ownerName: 'R Sharma',
  city: 'Orderville',
  address: '12 Civil Lines, Orderville 226001',
  drugLicenceNumber: 'UP-DL-1234',
  drugLicenceValidUntil: '2030-12-31',
  pharmacistName: 'A Sharma',
  pharmacistRegistrationNumber: 'PH-555',
  gstNumber: '09ABCDE1234F1Z5',
  homeDelivery: true,
});

/** The shop's order inbox and the patient's own orders over HTTP (PH-46). */
describe('pharmacy orders in the console', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('ord');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne(
          { email: identifier },
          { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } },
        );
    }
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    return cookieJar(res);
  }

  let adminJar: string[];
  interface Shop {
    unitId: string;
    ownerJar: string[];
    productId: Types.ObjectId;
    slug: string;
  }
  async function makeShop(name: string): Promise<Shop> {
    const ownerJar = await account(`${name} owner`);
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({ applications: [{ kind: 'pharmacy', profile: form(name) }] })
      .expect(201);
    const unit = await db.collection('units').findOne({ name });
    const unitId = String(unit!._id);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    // Open all day, delivers to 226001, takes pickup.
    await db.collection('pharmacyShops').updateOne(
      { unitId: new Types.ObjectId(unitId) },
      {
        $set: {
          isOpen: true,
          isListed: true,
          pickupEnabled: true,
          phone: '+919876543210',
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
    const shop = await db
      .collection('pharmacyShops')
      .findOne({ unitId: new Types.ObjectId(unitId) });
    const productId = new Types.ObjectId();
    await db.collection('pharmacyProducts').insertOne({
      _id: productId,
      unitId: new Types.ObjectId(unitId),
      name: 'Order item',
      form: 'tablet',
      mrpPaise: 5000,
      pricePaise: 4000,
      gstPercent: 12,
      stock: 50,
      lowStockAt: 2,
      images: [],
      batches: [],
      prescriptionRequired: false,
      active: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { unitId, ownerJar, productId, slug: String(shop!['slug']) };
  }

  async function staffJar(shop: Shop, username: string, permissions: readonly string[]) {
    await http()
      .post(`/api/v1/console/workspaces/${shop.unitId}/staff`)
      .set('Cookie', shop.ownerJar)
      .send({ name: `Staff ${username}`, username, password: PASSWORD, permissions })
      .expect(201);
    return cookieJar(
      await post('console/auth/login', { identifier: username, password: PASSWORD }).expect(200),
    );
  }

  let shopA: Shop;
  let shopB: Shop;
  let patient: Session;
  let addressId: string;
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  let keySeq = 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    adminJar = await account('Admin Person', true);
    shopA = await makeShop('Alpha Pharmacy');
    shopB = await makeShop('Beta Pharmacy');
    patient = await login(app);
    addressId = (
      (
        await http()
          .post('/api/v1/me/addresses')
          .set('Authorization', patient.auth)
          .send({
            label: 'Home',
            name: 'Asha Rao',
            phone: '+919876543210',
            line1: '12 Lake Road',
            city: 'Orderville',
            state: 'UP',
            pincode: '226001',
          })
          .expect(201)
      ).body as { id: string }
    ).id;
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const stockOf = async (shop: Shop) =>
    (await db.collection('pharmacyProducts').findOne({ _id: shop.productId }))?.['stock'] as number;
  const shopUrl = (shop: Shop, tail = '') =>
    `/api/v1/console/workspaces/${shop.unitId}/pharmacy/orders${tail}`;

  /** The patient orders one item (delivery, 4000 + 3000 = 7000 paise); `pay` pays it with the demo button. */
  async function order(shop: Shop, pay: boolean, who: Session = patient) {
    await http()
      .post(`${CART}/items`)
      .set('Authorization', who.auth)
      .send({ productId: shop.productId.toHexString(), qty: 1 })
      .expect(201);
    keySeq += 1;
    const res = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', who.auth)
          .set('Idempotency-Key', `console-orders-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId,
            phone: '+919876543210',
            expectedTotalPaise: 7000,
          })
          .expect(201)
      ).body,
    );
    if (pay)
      await http()
        .post(`${ORDERS}/${res.order.id}/pay/demo`)
        .set('Authorization', who.auth)
        .expect(200);
    return res.order.id;
  }

  it('walks an order accept, pack, dispatch with the right people, and shows the shop no secrets', async () => {
    const pharmacist = await staffJar(shopA, 'pharma.one', PHARMACY_ROLE_PERMISSIONS.pharmacist);
    const manager = await staffJar(shopA, 'manager.one', PHARMACY_ROLE_PERMISSIONS.manager);
    const nobody = await staffJar(shopA, 'nobody.one', []);
    const id = await order(shopA, true);

    // The inbox: newest first, with the time to answer; the order is the shop's, not shop B's.
    const list = PharmacyShopOrderPageSchema.parse(
      (await http().get(shopUrl(shopA)).set('Cookie', pharmacist).expect(200)).body,
    );
    expect(
      list.items.some((r) => r.id === id && r.status === 'placed' && r.respondBy !== null),
    ).toBe(true);
    await http().get(shopUrl(shopA)).set('Cookie', nobody).expect(403);
    await http()
      .get(shopUrl(shopA, `/${id}`))
      .set('Cookie', nobody)
      .expect(403);

    const one = (
      await http()
        .get(shopUrl(shopA, `/${id}`))
        .set('Cookie', pharmacist)
        .expect(200)
    ).body as Record<string, unknown>;
    expect(PharmacyShopOrderSchema.safeParse(one).success).toBe(true);
    expect(one['actions']).toEqual(['accepted', 'rejected']);
    for (const secret of [
      'deliveryOtp',
      'Sealed',
      'idempotency',
      'gatewayOrderId',
      'paymentId',
      'userId',
    ]) {
      expect(JSON.stringify(one)).not.toContain(secret);
    }

    await http()
      .post(shopUrl(shopA, `/${id}/pack`))
      .set('Cookie', pharmacist)
      .expect(409);
    expect(
      (
        await http()
          .post(shopUrl(shopA, `/${id}/accept`))
          .set('Cookie', nobody)
          .expect(403)
      ).status,
    ).toBe(403);
    const accepted = PharmacyShopOrderSchema.parse(
      (
        await http()
          .post(shopUrl(shopA, `/${id}/accept`))
          .set('Cookie', pharmacist)
          .expect(200)
      ).body,
    );
    expect(accepted.status).toBe('accepted');
    await http()
      .post(shopUrl(shopA, `/${id}/accept`))
      .set('Cookie', pharmacist)
      .expect(409);

    const packed = PharmacyShopOrderSchema.parse(
      (
        await http()
          .post(shopUrl(shopA, `/${id}/pack`))
          .set('Cookie', pharmacist)
          .expect(200)
      ).body,
    );
    expect(packed.status).toBe('packed');
    // A pharmacist is not offered the hand-over to Doqto delivery and cannot do it; a manager can.
    expect(packed.actions).toEqual([]);
    await http()
      .post(shopUrl(shopA, `/${id}/dispatch`))
      .set('Cookie', pharmacist)
      .expect(403);
    const dispatched = PharmacyShopOrderSchema.parse(
      (
        await http()
          .post(shopUrl(shopA, `/${id}/dispatch`))
          .set('Cookie', manager)
          .expect(200)
      ).body,
    );
    expect(dispatched.status).toBe('dispatched');
    expect(dispatched.actions).toEqual([]);
    expect(dispatched.statusHistory.map((h) => [h.status, h.actor])).toEqual([
      ['payment_pending', 'patient'],
      ['placed', 'system'],
      ['accepted', 'shop'],
      ['packed', 'shop'],
      ['dispatched', 'shop'],
    ]);
    await http()
      .post(shopUrl(shopA, `/${id}/cancel`))
      .set('Cookie', shopA.ownerJar)
      .send({ reason: 'Too late now' })
      .expect(409);

    // The patient sees the same order, with no OTP before it is out for delivery.
    const mine = PharmacyOrderSchema.parse(
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body,
    );
    expect(mine).toMatchObject({ status: 'dispatched', deliveryOtp: null, canCancel: false });
  });

  it('reject restocks and refunds; cancel works only from accepted, with a reason', async () => {
    const before = await stockOf(shopA);
    const rejectedId = await order(shopA, true);
    expect(await stockOf(shopA)).toBe(before - 1);
    await http()
      .post(shopUrl(shopA, `/${rejectedId}/reject`))
      .set('Cookie', shopA.ownerJar)
      .send({})
      .expect(400);
    await http()
      .post(shopUrl(shopA, `/${rejectedId}/reject`))
      .set('Cookie', shopA.ownerJar)
      .send({ reason: 'no' })
      .expect(400);
    const rejected = PharmacyShopOrderSchema.parse(
      (
        await http()
          .post(shopUrl(shopA, `/${rejectedId}/reject`))
          .set('Cookie', shopA.ownerJar)
          .send({ reason: 'Out of stock today' })
          .expect(200)
      ).body,
    );
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: 'Out of stock today',
      payment: { status: 'refunded', refundedPaise: 7000 },
    });
    expect(await stockOf(shopA)).toBe(before);
    await http()
      .post(shopUrl(shopA, `/${rejectedId}/reject`))
      .set('Cookie', shopA.ownerJar)
      .send({ reason: 'Again no' })
      .expect(409);

    // Cancel: not from placed (reject it instead), yes from accepted.
    const id = await order(shopA, true);
    await http()
      .post(shopUrl(shopA, `/${id}/cancel`))
      .set('Cookie', shopA.ownerJar)
      .send({ reason: 'Changed mind' })
      .expect(409);
    await http()
      .post(shopUrl(shopA, `/${id}/accept`))
      .set('Cookie', shopA.ownerJar)
      .expect(200);
    const cancelled = PharmacyShopOrderSchema.parse(
      (
        await http()
          .post(shopUrl(shopA, `/${id}/cancel`))
          .set('Cookie', shopA.ownerJar)
          .send({ reason: 'Cannot supply' })
          .expect(200)
      ).body,
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', payment: { status: 'refunded' } });
    expect(await stockOf(shopA)).toBe(before);
    const patientView = PharmacyOrderSchema.parse(
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body,
    );
    expect(patientView).toMatchObject({
      status: 'cancelled',
      reason: 'Cannot supply',
      canCancel: false,
    });
  });

  it('keeps shops and patients apart, and hides unpaid orders from the shop', async () => {
    const unpaid = await order(shopA, false);
    const paid = await order(shopA, true);
    // Shop B cannot see shop A's order, in its own workspace or in A's.
    await http()
      .get(shopUrl(shopB, `/${paid}`))
      .set('Cookie', shopB.ownerJar)
      .expect(404);
    await http()
      .post(shopUrl(shopB, `/${paid}/accept`))
      .set('Cookie', shopB.ownerJar)
      .expect(404);
    await http()
      .get(shopUrl(shopA, `/${paid}`))
      .set('Cookie', shopB.ownerJar)
      .expect(403);
    const listB = PharmacyShopOrderPageSchema.parse(
      (await http().get(shopUrl(shopB)).set('Cookie', shopB.ownerJar).expect(200)).body,
    );
    expect(listB.items).toEqual([]);
    // An order nobody paid is not the shop's business yet.
    await http()
      .get(shopUrl(shopA, `/${unpaid}`))
      .set('Cookie', shopA.ownerJar)
      .expect(404);
    const listA = PharmacyShopOrderPageSchema.parse(
      (await http().get(shopUrl(shopA)).set('Cookie', shopA.ownerJar).expect(200)).body,
    );
    expect(listA.items.some((r) => r.id === unpaid)).toBe(false);
    expect(listA.items.some((r) => r.id === paid)).toBe(true);
    // Search by order number and a status filter.
    const number = (
      (await http().get(`${ORDERS}/${paid}`).set('Authorization', patient.auth).expect(200))
        .body as { number: string }
    ).number;
    const found = PharmacyShopOrderPageSchema.parse(
      (
        await http()
          .get(`${shopUrl(shopA)}?q=${number}`)
          .set('Cookie', shopA.ownerJar)
          .expect(200)
      ).body,
    );
    expect(found.items.map((r) => r.id)).toEqual([paid]);
    await http()
      .get(`${shopUrl(shopA)}?status=shipped`)
      .set('Cookie', shopA.ownerJar)
      .expect(400);

    // Another patient cannot read or cancel it.
    const other = await login(app);
    await http().get(`${ORDERS}/${paid}`).set('Authorization', other.auth).expect(404);
    await http()
      .post(`${ORDERS}/${paid}/cancel`)
      .set('Authorization', other.auth)
      .send({})
      .expect(404);
    await http().get(ORDERS).set('Authorization', other.auth).expect(200);
    await http().get(ORDERS).expect(401);
  });

  it('lets the patient cancel before packing (refund and restock), lists open orders first', async () => {
    const before = await stockOf(shopA);
    const unpaid = await order(shopA, false);
    const cancelledUnpaid = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${unpaid}/cancel`)
          .set('Authorization', patient.auth)
          .send({})
          .expect(200)
      ).body,
    );
    expect(cancelledUnpaid.status).toBe('cancelled');
    expect(await stockOf(shopA)).toBe(before);

    const paid = await order(shopA, true);
    const cancelled = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${paid}/cancel`)
          .set('Authorization', patient.auth)
          .send({ reason: 'Not needed' })
          .expect(200)
      ).body,
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      reason: 'Not needed',
      payment: { status: 'refunded' },
    });
    expect(await stockOf(shopA)).toBe(before);
    await http()
      .post(`${ORDERS}/${paid}/cancel`)
      .set('Authorization', patient.auth)
      .send({})
      .expect(409);

    // Packed orders can no longer be cancelled by the patient.
    const packed = await order(shopA, true);
    await http()
      .post(shopUrl(shopA, `/${packed}/accept`))
      .set('Cookie', shopA.ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(shopA, `/${packed}/pack`))
      .set('Cookie', shopA.ownerJar)
      .expect(200);
    await http()
      .post(`${ORDERS}/${packed}/cancel`)
      .set('Authorization', patient.auth)
      .send({})
      .expect(409);

    // The list: the order still in progress comes before the finished ones.
    const all = PharmacyOrderPageSchema.parse(
      (await http().get(`${ORDERS}?limit=50`).set('Authorization', patient.auth).expect(200)).body,
    );
    expect(all.items[0]?.id).toBe(packed);
    const firstFinished = all.items.findIndex((o) =>
      ['cancelled', 'rejected', 'delivered', 'expired'].includes(o.status),
    );
    const lastOpen = all.items
      .map((o) => !['cancelled', 'rejected', 'delivered', 'expired'].includes(o.status))
      .lastIndexOf(true);
    expect(lastOpen).toBeLessThan(firstFinished);
    const past = PharmacyOrderPageSchema.parse(
      (await http().get(`${ORDERS}?filter=past`).set('Authorization', patient.auth).expect(200))
        .body,
    );
    expect(
      past.items.every((o) => ['cancelled', 'rejected', 'delivered', 'expired'].includes(o.status)),
    ).toBe(true);
    const page1 = PharmacyOrderPageSchema.parse(
      (await http().get(`${ORDERS}?limit=2`).set('Authorization', patient.auth).expect(200)).body,
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
  });
});
