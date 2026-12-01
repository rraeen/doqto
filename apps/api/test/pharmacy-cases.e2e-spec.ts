import {
  CreatePharmacyOrderResponseSchema,
  PHARMACY_PROBLEM_WINDOW_HOURS,
  PharmacyDisputePageSchema,
  PharmacyDisputeSchema,
  PharmacyOrderSchema,
  PharmacyShopOrderSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { PharmacyPartialFillService } from '../src/pharmacy/pharmacy-partial-fill.service';
import { createTestApp } from './app';
import { login } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.77.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

/** Partial fill, refunds and problem reports over HTTP with the real database (PH-51). */
describe('pharmacy partial fill and disputes', () => {
  let app: INestApplication;
  let db: Connection;
  let partialFill: PharmacyPartialFillService;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('cas');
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

  let adminJar: string[];
  let ownerJar: string[];
  let nobodyJar: string[];
  let otherOwnerJar: string[];
  let unitId: string;
  let otherUnitId: string;
  let itemA: Types.ObjectId;
  let itemB: Types.ObjectId;
  let patient: Awaited<ReturnType<typeof login>>;
  let addressId: string;
  let keySeq = 0;
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  const P = '/api/v1/platform/pharmacy-orders';
  const D = '/api/v1/platform/pharmacy-disputes';
  const shopUrl = (tail: string, unit = unitId) =>
    `/api/v1/console/workspaces/${unit}/pharmacy/orders${tail}`;

  async function makeShop(name: string, jar: string[]) {
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', jar)
      .send({
        applications: [
          {
            kind: 'pharmacy',
            profile: {
              storeName: name,
              ownerName: 'R Sharma',
              city: 'Caseville',
              address: '12 Civil Lines, Caseville 226001',
              drugLicenceNumber: 'UP-DL-1234',
              drugLicenceValidUntil: '2030-12-31',
              pharmacistName: 'A Sharma',
              pharmacistRegistrationNumber: 'PH-555',
              gstNumber: '09ABCDE1234F1Z5',
              homeDelivery: true,
            },
          },
        ],
      })
      .expect(201);
    const id = String((await db.collection('units').findOne({ name }))!._id);
    await http()
      .post(`/api/v1/platform/applications/${id}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    await db.collection('pharmacyShops').updateOne(
      { unitId: new Types.ObjectId(id) },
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
    return id;
  }

  const product = (unit: string, name: string, pricePaise: number) => ({
    _id: new Types.ObjectId(),
    unitId: new Types.ObjectId(unit),
    name,
    form: 'tablet',
    mrpPaise: pricePaise + 1000,
    pricePaise,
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

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    partialFill = app.get(PharmacyPartialFillService);
    adminJar = await account('Admin Person', true);
    ownerJar = await account('Case Owner');
    otherOwnerJar = await account('Other Owner');
    unitId = await makeShop('Case Pharmacy', ownerJar);
    otherUnitId = await makeShop('Other Case Pharmacy', otherOwnerJar);
    const a = product(unitId, 'Case item A', 4000);
    const b = product(unitId, 'Case item B', 2000);
    itemA = a._id;
    itemB = b._id;
    await db.collection('pharmacyProducts').insertMany([a, b]);
    await http()
      .post(`/api/v1/console/workspaces/${unitId}/staff`)
      .set('Cookie', ownerJar)
      .send({ name: 'Nobody', username: 'case.nobody', password: PASSWORD, permissions: [] })
      .expect(201);
    nobodyJar = cookieJar(
      await post('console/auth/login', { identifier: 'case.nobody', password: PASSWORD }).expect(
        200,
      ),
    );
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
            city: 'Caseville',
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

  const stockOf = async (id: Types.ObjectId) =>
    (await db.collection('pharmacyProducts').findOne({ _id: id }))?.['stock'] as number;
  const stored = (id: string) =>
    db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });

  /** One A (4000) and two B (2000 each): items 8000, delivery 3000, total 11000. The shop has accepted it. */
  async function accepted(who = patient): Promise<string> {
    for (const [id, qty] of [
      [itemA, 1],
      [itemB, 2],
    ] as const) {
      await http()
        .post(`${CART}/items`)
        .set('Authorization', who.auth)
        .send({ productId: id.toHexString(), qty })
        .expect(201);
    }
    keySeq += 1;
    const id = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', who.auth)
          .set('Idempotency-Key', `cases-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId,
            phone: '+919876543210',
            expectedTotalPaise: 11000,
          })
          .expect(201)
      ).body,
    ).order.id;
    await http().post(`${ORDERS}/${id}/pay/demo`).set('Authorization', who.auth).expect(200);
    await http()
      .post(shopUrl(`/${id}/accept`))
      .set('Cookie', ownerJar)
      .expect(200);
    return id;
  }
  const unavailable = (id: string, productId: Types.ObjectId, jar = ownerJar, reason?: string) =>
    http()
      .post(shopUrl(`/${id}/unavailable`))
      .set('Cookie', jar)
      .send({ productId: productId.toHexString(), ...(reason ? { reason } : {}) });
  const mine = async (id: string, who = patient) =>
    PharmacyOrderSchema.parse(
      (await http().get(`${ORDERS}/${id}`).set('Authorization', who.auth).expect(200)).body,
    );

  async function delivered(id: string): Promise<void> {
    await http()
      .post(shopUrl(`/${id}/pack`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${id}/dispatch`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = (await mine(id)).deliveryOtp!;
    await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(200);
  }

  it('partial fill: the shop marks an item, nothing packs until the patient accepts, the bill and refund are exact', async () => {
    const stockA = await stockOf(itemA);
    const stockB = await stockOf(itemB);
    const id = await accepted();
    expect(await stockOf(itemB)).toBe(stockB - 2);

    // Role and shop checks first.
    await unavailable(id, itemB, nobodyJar).expect(403);
    await http()
      .post(shopUrl(`/${id}/unavailable`, otherUnitId))
      .set('Cookie', otherOwnerJar)
      .send({ productId: itemB.toHexString() })
      .expect(404);
    await unavailable(id, new Types.ObjectId()).expect(404);
    await http()
      .post(shopUrl(`/${id}/unavailable`))
      .set('Cookie', ownerJar)
      .send({ productId: 'nope' })
      .expect(400);

    const marked = PharmacyShopOrderSchema.parse(
      (await unavailable(id, itemB, ownerJar, 'Out of stock since morning').expect(200)).body,
    );
    expect(marked.partialFill).toMatchObject({
      status: 'awaiting_patient',
      reason: 'Out of stock since morning',
    });
    expect(marked.partialFill?.lines).toMatchObject([{ qty: 2, linePaise: 4000 }]);
    expect(marked.partialFill?.respondBy).not.toBeNull();
    expect(marked.items.find((i) => i.productId === itemB.toHexString())?.unavailable).toBe(true);
    expect(marked.actions).not.toContain('packed');
    await unavailable(id, itemB).expect(409);
    // Marking the last live line would empty the order.
    await unavailable(id, itemA).expect(409);
    await http()
      .post(shopUrl(`/${id}/pack`))
      .set('Cookie', ownerJar)
      .expect(409);

    // The patient sees the question; another patient cannot answer it.
    const waiting = await mine(id);
    expect(waiting.partialFill?.status).toBe('awaiting_patient');
    const stranger = await login(app);
    await http()
      .post(`${ORDERS}/${id}/partial-fill/accept`)
      .set('Authorization', stranger.auth)
      .expect(404);

    const done = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${id}/partial-fill/accept`)
          .set('Authorization', patient.auth)
          .expect(200)
      ).body,
    );
    // Items 4000, delivery stays 3000, total 7000; 4000 back to the patient.
    expect(done.bill).toMatchObject({ itemsPaise: 4000, deliveryFeePaise: 3000, totalPaise: 7000 });
    expect(done.partialFill).toMatchObject({
      status: 'accepted',
      refundPaise: 4000,
      newTotalPaise: 7000,
      respondBy: null,
    });
    expect(done.payment).toMatchObject({ status: 'paid', refundedPaise: 4000 });
    expect(done.items.find((i) => i.productId === itemB.toHexString())?.unavailable).toBe(true);
    expect(await stockOf(itemB)).toBe(stockB);
    expect(await stockOf(itemA)).toBe(stockA - 1);
    // The delivery code and the kept lines' prices are untouched.
    const doc = await stored(id);
    expect(String(doc?.['deliveryOtpHash'])).toMatch(/^[0-9a-f]{64}$/);
    expect(
      (
        doc?.['items'] as { productId: Types.ObjectId; pricePaise: number; removed: boolean }[]
      ).find((i) => i.productId.equals(itemA)),
    ).toMatchObject({ pricePaise: 4000, removed: false });

    // A second accept or decline is refused, and nothing moves again.
    await http()
      .post(`${ORDERS}/${id}/partial-fill/accept`)
      .set('Authorization', patient.auth)
      .expect(409);
    await http()
      .post(`${ORDERS}/${id}/partial-fill/decline`)
      .set('Authorization', patient.auth)
      .expect(409);
    expect(await stockOf(itemB)).toBe(stockB);
    const refundEntries = await db
      .collection('pharmacyLedger')
      .find({ orderId: new Types.ObjectId(id), type: 'refund' })
      .toArray();
    expect(refundEntries).toHaveLength(1);
    expect(refundEntries[0]?.['amountPaise']).toBe(-4000);

    // The shop can pack now; a later cancel never refunds more than was paid.
    await http()
      .post(`${ORDERS}/${id}/cancel`)
      .set('Authorization', patient.auth)
      .send({ reason: 'Changed my mind' })
      .expect(200);
    const final = await mine(id);
    expect(final).toMatchObject({
      status: 'cancelled',
      payment: { status: 'refunded', refundedPaise: 11000 },
    });
    expect(await stockOf(itemA)).toBe(stockA);
    expect(await stockOf(itemB)).toBe(stockB);
    const total = (
      await db
        .collection('pharmacyLedger')
        .find({ orderId: new Types.ObjectId(id), type: 'refund' })
        .toArray()
    ).reduce((n, e) => n + (e['amountPaise'] as number), 0);
    expect(total).toBe(-11000);
  });

  it('partial fill: more items in one round, then the shop packs and delivers the smaller order', async () => {
    const id = await accepted();
    await unavailable(id, itemB).expect(200);
    const again = await http()
      .post(shopUrl(`/${id}/unavailable`))
      .set('Cookie', ownerJar)
      .send({ productId: itemA.toHexString() });
    expect(again.status).toBe(409);
    await http()
      .post(`${ORDERS}/${id}/partial-fill/accept`)
      .set('Authorization', patient.auth)
      .expect(200);
    await delivered(id);
    expect((await mine(id)).status).toBe('delivered');
    expect((await mine(id)).bill.totalPaise).toBe(7000);
  });

  it('partial fill: declining cancels the whole order and refunds everything', async () => {
    const stockA = await stockOf(itemA);
    const stockB = await stockOf(itemB);
    const id = await accepted();
    await unavailable(id, itemA).expect(200);
    const out = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${id}/partial-fill/decline`)
          .set('Authorization', patient.auth)
          .expect(200)
      ).body,
    );
    expect(out).toMatchObject({
      status: 'cancelled',
      payment: { status: 'refunded', refundedPaise: 11000 },
      partialFill: { status: 'declined' },
    });
    expect(await stockOf(itemA)).toBe(stockA);
    expect(await stockOf(itemB)).toBe(stockB);
    await http()
      .post(`${ORDERS}/${id}/partial-fill/accept`)
      .set('Authorization', patient.auth)
      .expect(409);
  });

  it('partial fill: no answer in time cancels the order with a full refund', async () => {
    const stockA = await stockOf(itemA);
    const id = await accepted();
    await unavailable(id, itemB).expect(200);
    // Not yet late: the job leaves it alone.
    expect(await partialFill.expireStale(new Date())).toBe(0);
    await db
      .collection('pharmacyOrders')
      .updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { 'partialFill.requestedAt': new Date(Date.now() - 20 * 60_000) } },
      );
    expect(await partialFill.expireStale(new Date())).toBeGreaterThanOrEqual(1);
    expect(await partialFill.expireStale(new Date())).toBe(0);
    const out = await mine(id);
    expect(out).toMatchObject({
      status: 'cancelled',
      payment: { status: 'refunded', refundedPaise: 11000 },
      partialFill: { status: 'expired' },
    });
    expect(await stockOf(itemA)).toBe(stockA);
  });

  it('partial fill: only while accepted', async () => {
    await http()
      .post(`${CART}/items`)
      .set('Authorization', patient.auth)
      .send({ productId: itemA.toHexString(), qty: 1 })
      .expect(201);
    await http()
      .post(`${CART}/items`)
      .set('Authorization', patient.auth)
      .send({ productId: itemB.toHexString(), qty: 1 })
      .expect(201);
    keySeq += 1;
    const placedId = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', patient.auth)
          .set('Idempotency-Key', `cases-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId,
            phone: '+919876543210',
            expectedTotalPaise: 9000,
          })
          .expect(201)
      ).body,
    ).order.id;
    await http()
      .post(`${ORDERS}/${placedId}/pay/demo`)
      .set('Authorization', patient.auth)
      .expect(200);
    await unavailable(placedId, itemB).expect(409);
    await http()
      .post(shopUrl(`/${placedId}/accept`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${placedId}/pack`))
      .set('Cookie', ownerJar)
      .expect(200);
    await unavailable(placedId, itemB).expect(409);
  });

  it('problem reports: only for delivered orders, once per reason, within the window', async () => {
    const id = await accepted();
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'wrong_item', note: 'Got a different strip' })
      .expect(409);
    await delivered(id);
    const stranger = await login(app);
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', stranger.auth)
      .send({ kind: 'wrong_item', note: 'Not mine to report' })
      .expect(404);
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'spoiled', note: 'Unknown kind' })
      .expect(400);

    const reported = PharmacyOrderSchema.parse(
      (
        await http()
          .post(`${ORDERS}/${id}/report-problem`)
          .set('Authorization', patient.auth)
          .send({ kind: 'wrong_item', note: 'Got a different strip' })
          .expect(200)
      ).body,
    );
    expect(reported.dispute).toMatchObject({ kind: 'wrong_item', status: 'open' });
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'wrong_item', note: 'Same thing again' })
      .expect(409);
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'damaged_item', note: 'Box was crushed' })
      .expect(200);
    // The record keeps ids and the reason, never the patient's words.
    const rows = await db
      .collection('pharmacyDisputes')
      .find({ orderId: new Types.ObjectId(id) })
      .toArray();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/different strip|crushed|missing/i);

    // Too late.
    const late = await accepted();
    await delivered(late);
    await db.collection('pharmacyOrders').updateOne(
      { _id: new Types.ObjectId(late) },
      {
        $set: {
          deliveredAt: new Date(Date.now() - (PHARMACY_PROBLEM_WINDOW_HOURS + 1) * 3_600_000),
        },
      },
    );
    await http()
      .post(`${ORDERS}/${late}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'wrong_item', note: 'Noticed it late' })
      .expect(409);
  });

  it('disputes: only the Doqto team, resolve with a refund within what is left, audit-logged', async () => {
    const id = await accepted();
    await delivered(id);
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'missing_item', note: 'One strip was missing' })
      .expect(200);
    const disputeId = String(
      (await db
        .collection('pharmacyDisputes')
        .findOne({ orderId: new Types.ObjectId(id), kind: 'missing_item' }))!._id,
    );

    await http().get(D).expect(401);
    await http().get(D).set('Cookie', ownerJar).expect(403);
    await http()
      .post(`${D}/${disputeId}/resolve`)
      .set('Cookie', ownerJar)
      .send({ outcome: 'rejected', note: 'Not allowed here' })
      .expect(403);

    const open = PharmacyDisputePageSchema.parse(
      (await http().get(`${D}?status=open`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(open.items.some((d) => d.id === disputeId && d.kind === 'missing_item')).toBe(true);
    const one = PharmacyDisputeSchema.parse(
      (await http().get(`${D}/${disputeId}`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(one).toMatchObject({ status: 'open', shopName: 'Case Pharmacy', refundedPaise: 0 });
    await http().get(`${D}?status=bogus`).set('Cookie', adminJar).expect(400);

    // A refund needs an amount, and not more than the order has left.
    await http()
      .post(`${D}/${disputeId}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'refunded', note: 'Refund the strip' })
      .expect(400);
    await http()
      .post(`${D}/${disputeId}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'resolved', note: 'Fine', refundPaise: 100 })
      .expect(400);
    await http()
      .post(`${D}/${disputeId}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'refunded', note: 'Too much', refundPaise: 11001 })
      .expect(409);
    expect(
      PharmacyDisputeSchema.parse(
        (await http().get(`${D}/${disputeId}`).set('Cookie', adminJar).expect(200)).body,
      ).status,
    ).toBe('open');

    const closed = PharmacyDisputeSchema.parse(
      (
        await http()
          .post(`${D}/${disputeId}/resolve`)
          .set('Cookie', adminJar)
          .send({ outcome: 'refunded', note: 'Strip missing, refunded', refundPaise: 1500 })
          .expect(200)
      ).body,
    );
    expect(closed).toMatchObject({
      status: 'refunded',
      refundedPaise: 1500,
      resolutionNote: 'Strip missing, refunded',
    });
    await http()
      .post(`${D}/${disputeId}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'resolved', note: 'Again please' })
      .expect(409);

    const after = await mine(id);
    expect(after.dispute).toMatchObject({ status: 'refunded' });
    expect(after.payment).toMatchObject({ status: 'paid', refundedPaise: 1500 });
    const refunds = await db
      .collection('pharmacyLedger')
      .find({ orderId: new Types.ObjectId(id), type: 'refund' })
      .toArray();
    expect(refunds.map((r) => r['amountPaise'])).toEqual([-1500]);
    const audit = await db
      .collection('auditLogs')
      .findOne({ entityId: new Types.ObjectId(disputeId), action: 'pharmacy.dispute_resolve' });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).toContain(String((await stored(id))?.['number']));
    expect(JSON.stringify(audit)).not.toMatch(/Lake Road|9876543210|Case item/);
  });
});
