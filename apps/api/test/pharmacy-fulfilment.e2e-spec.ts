import {
  CreatePharmacyOrderResponseSchema,
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PharmacyAdminOrderPageSchema,
  PharmacyAdminOrderSchema,
  PharmacyOrderSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.66.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

/** The whole life of an order, ending with Doqto staff delivering it against the patient's OTP (PH-50). */
describe('pharmacy fulfilment by Doqto staff', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('ful');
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
  let unitId: string;
  let productId: Types.ObjectId;
  let patient: Awaited<ReturnType<typeof login>>;
  let addressId: string;
  let keySeq = 0;
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  const P = '/api/v1/platform/pharmacy-orders';
  const shopUrl = (tail: string) => `/api/v1/console/workspaces/${unitId}/pharmacy/orders${tail}`;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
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
              storeName: 'Fulfil Pharmacy',
              ownerName: 'R Sharma',
              city: 'Fulfilville',
              address: '12 Civil Lines, Fulfilville 226001',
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
    unitId = String((await db.collection('units').findOne({ name: 'Fulfil Pharmacy' }))!._id);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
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
    productId = new Types.ObjectId();
    await db.collection('pharmacyProducts').insertOne({
      _id: productId,
      unitId: new Types.ObjectId(unitId),
      name: 'Fulfil item',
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
            city: 'Fulfilville',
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

  const stock = async () =>
    (await db.collection('pharmacyProducts').findOne({ _id: productId }))?.['stock'] as number;

  /** An order the shop has accepted, packed and dispatched, so Doqto delivery can take it. */
  async function dispatched(): Promise<string> {
    await http()
      .post(`${CART}/items`)
      .set('Authorization', patient.auth)
      .send({ productId: productId.toHexString(), qty: 1 })
      .expect(201);
    keySeq += 1;
    const id = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', patient.auth)
          .set('Idempotency-Key', `fulfil-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId,
            phone: '+919876543210',
            expectedTotalPaise: 7000,
          })
          .expect(201)
      ).body,
    ).order.id;
    await http().post(`${ORDERS}/${id}/pay/demo`).set('Authorization', patient.auth).expect(200);
    for (const step of ['accept', 'pack', 'dispatch']) {
      await http()
        .post(shopUrl(`/${id}/${step}`))
        .set('Cookie', ownerJar)
        .expect(200);
    }
    return id;
  }
  const patientOtp = async (id: string) =>
    (
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body as {
        deliveryOtp: string | null;
      }
    ).deliveryOtp;
  const wrongOtp = (right: string) => (right === '000000' ? '111111' : '000000');

  it('is for the Doqto team only: signed out 401, a provider 403', async () => {
    const id = new Types.ObjectId().toHexString();
    const calls: [string, string, object?][] = [
      ['get', P],
      ['get', `${P}/${id}`],
      ['post', `${P}/${id}/out-for-delivery`],
      ['post', `${P}/${id}/deliver`, { otp: '123456' }],
      ['post', `${P}/${id}/cancel`, { reason: 'No reason really' }],
      ['post', `${P}/${id}/unlock-otp`, { reason: 'No reason really' }],
    ];
    for (const [method, url, body] of calls) {
      const send = (jar?: string[]) => {
        const r = (http() as unknown as Record<string, (u: string) => request.Test>)[method]!(url);
        return (jar ? r.set('Cookie', jar) : r).send(body ?? {});
      };
      await send().expect(401);
      await send(ownerJar).expect(403);
    }
    await http().get(`${P}/${id}`).set('Cookie', adminJar).expect(404);
  });

  it('walks place, pay, accept, pack, dispatch, out for delivery, deliver with the OTP', async () => {
    const id = await dispatched();
    expect(await patientOtp(id)).toBeNull();

    // The delivery queue: the dispatched order is in it; the admin shape has no OTP.
    const queue = PharmacyAdminOrderPageSchema.parse(
      (await http().get(`${P}?status=dispatched`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(
      queue.items.some(
        (r) => r.id === id && r.shopName === 'Fulfil Pharmacy' && r.pincode === '226001',
      ),
    ).toBe(true);
    const one = (await http().get(`${P}/${id}`).set('Cookie', adminJar).expect(200)).body as Record<
      string,
      unknown
    >;
    expect(PharmacyAdminOrderSchema.safeParse(one).success).toBe(true);
    expect(one['actions']).toEqual(['out_for_delivery', 'cancelled']);
    for (const secret of [
      'deliveryOtp',
      'Sealed',
      'otpLockedAt',
      'gatewayOrderId',
      'paymentId',
      'userId',
      'idempotency',
    ]) {
      expect(JSON.stringify(one)).not.toContain(secret);
    }
    // Delivering before it is out for delivery is refused.
    await http()
      .post(`${P}/${id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp: '123456' })
      .expect(409);

    const out = PharmacyAdminOrderSchema.parse(
      (await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(out).toMatchObject({
      status: 'out_for_delivery',
      otpAttemptsLeft: PHARMACY_DELIVERY_OTP_ATTEMPTS,
    });
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(409);

    // Only now does the patient see the code; the shop never does.
    const otp = (await patientOtp(id))!;
    expect(otp).toMatch(/^\d{6}$/);
    const shopView = JSON.stringify(
      (
        await http()
          .get(shopUrl(`/${id}`))
          .set('Cookie', ownerJar)
          .expect(200)
      ).body,
    );
    expect(shopView).not.toContain(otp);
    expect(JSON.stringify(out)).not.toContain(otp);

    await http()
      .post(`${P}/${id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp: '12345' })
      .expect(400);
    const bad = await http()
      .post(`${P}/${id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp: wrongOtp(otp) })
      .expect(400);
    expect(bad.body).toMatchObject({
      error: { code: 'OTP_INVALID', details: { attemptsLeft: PHARMACY_DELIVERY_OTP_ATTEMPTS - 1 } },
    });

    const done = PharmacyAdminOrderSchema.parse(
      (await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(200))
        .body,
    );
    expect(done).toMatchObject({
      status: 'delivered',
      settlementEligible: true,
      otpAttemptsLeft: null,
      actions: [],
    });
    expect(done.statusHistory.map((h) => [h.status, h.actor]).slice(-2)).toEqual([
      ['out_for_delivery', 'doqto_delivery'],
      ['delivered', 'doqto_delivery'],
    ]);
    // Single use.
    await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(409);

    const stored = await db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });
    expect(stored?.['deliveredAt']).toBeInstanceOf(Date);
    expect(stored?.['deliveryStaffId']).toBeTruthy();
    // The patient no longer sees a code, and the ledger now has the sale for the shop.
    expect(await patientOtp(id)).toBeNull();
    expect(
      PharmacyOrderSchema.parse(
        (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body,
      ).status,
    ).toBe('delivered');
    const ledger = await db
      .collection('pharmacyLedger')
      .countDocuments({ orderId: new Types.ObjectId(id) });
    expect(ledger).toBeGreaterThan(0);

    // Audit: who did what, to which order number, and no personal data or code.
    const audits = await db
      .collection('auditLogs')
      .find({ entityId: new Types.ObjectId(id) })
      .toArray();
    expect(audits.map((a) => a['action']).sort()).toEqual([
      'pharmacy.order_delivered',
      'pharmacy.order_out_for_delivery',
    ]);
    const text = JSON.stringify(audits);
    expect(text).toContain(String(stored?.['number']));
    expect(text).not.toContain(otp);
    expect(text).not.toMatch(/Lake Road|9876543210|Fulfil item/);
  });

  it('locks the code after five wrong tries until an admin unlocks it', async () => {
    const id = await dispatched();
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = (await patientOtp(id))!;
    for (let n = 1; n < PHARMACY_DELIVERY_OTP_ATTEMPTS; n += 1) {
      await http()
        .post(`${P}/${id}/deliver`)
        .set('Cookie', adminJar)
        .send({ otp: wrongOtp(otp) })
        .expect(400);
    }
    const locked = await http()
      .post(`${P}/${id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp: wrongOtp(otp) })
      .expect(400);
    expect(locked.body).toMatchObject({ error: { code: 'OTP_LOCKED' } });
    // Even the right code is refused now.
    const refused = await http()
      .post(`${P}/${id}/deliver`)
      .set('Cookie', adminJar)
      .send({ otp })
      .expect(400);
    expect(refused.body).toMatchObject({ error: { code: 'OTP_LOCKED' } });
    expect((await http().get(`${P}/${id}`).set('Cookie', adminJar).expect(200)).body).toMatchObject(
      { otpAttemptsLeft: 0, status: 'out_for_delivery' },
    );

    await http()
      .post(`${P}/${id}/unlock-otp`)
      .set('Cookie', adminJar)
      .send({ reason: 'no' })
      .expect(400);
    await http()
      .post(`${P}/${id}/unlock-otp`)
      .set('Cookie', ownerJar)
      .send({ reason: 'Patient confirmed by phone' })
      .expect(403);
    const open = PharmacyAdminOrderSchema.parse(
      (
        await http()
          .post(`${P}/${id}/unlock-otp`)
          .set('Cookie', adminJar)
          .send({ reason: 'Patient confirmed by phone' })
          .expect(200)
      ).body,
    );
    expect(open.otpAttemptsLeft).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    expect(
      (await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(200))
        .body,
    ).toMatchObject({ status: 'delivered' });

    const actions = (
      await db
        .collection('auditLogs')
        .find({ entityId: new Types.ObjectId(id) })
        .toArray()
    ).map((a) => a['action']);
    expect(actions).toEqual(
      expect.arrayContaining([
        'pharmacy.order_otp_locked',
        'pharmacy.order_otp_unlock',
        'pharmacy.order_delivered',
      ]),
    );
  });

  it('delivers exactly once when two staff submit the right code together', async () => {
    const id = await dispatched();
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = (await patientOtp(id))!;
    const [a, b] = await Promise.all([
      http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }),
      http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const entries = await db
      .collection('pharmacyLedger')
      .find({ orderId: new Types.ObjectId(id), type: 'commission' })
      .toArray();
    expect(entries.length).toBeLessThanOrEqual(1);
  });

  it('force-cancels with a reason: stock returns, the payment is refunded, the shop sees it', async () => {
    const before = await stock();
    const id = await dispatched();
    expect(await stock()).toBe(before - 1);
    await http().post(`${P}/${id}/cancel`).set('Cookie', adminJar).send({}).expect(400);
    const cancelled = PharmacyAdminOrderSchema.parse(
      (
        await http()
          .post(`${P}/${id}/cancel`)
          .set('Cookie', adminJar)
          .send({ reason: 'Patient not reachable' })
          .expect(200)
      ).body,
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      reason: 'Patient not reachable',
      payment: { status: 'refunded', refundedPaise: 7000 },
      settlementEligible: false,
    });
    expect(await stock()).toBe(before);
    await http()
      .post(`${P}/${id}/cancel`)
      .set('Cookie', adminJar)
      .send({ reason: 'Once more' })
      .expect(409);
    expect(
      (
        await http()
          .get(shopUrl(`/${id}`))
          .set('Cookie', ownerJar)
          .expect(200)
      ).body,
    ).toMatchObject({ status: 'cancelled' });
    const audit = await db
      .collection('auditLogs')
      .findOne({ entityId: new Types.ObjectId(id), action: 'pharmacy.order_cancel' });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).toContain('Patient not reachable');
  });

  it('searches by order number and filters by status', async () => {
    const id = await dispatched();
    const number = (
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body as {
        number: string;
      }
    ).number;
    const found = PharmacyAdminOrderPageSchema.parse(
      (await http().get(`${P}?q=${number}`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(found.items.map((r) => r.id)).toEqual([id]);
    await http().get(`${P}?status=shipped`).set('Cookie', adminJar).expect(400);
    const page = PharmacyAdminOrderPageSchema.parse(
      (await http().get(`${P}?limit=2`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
  });
});
