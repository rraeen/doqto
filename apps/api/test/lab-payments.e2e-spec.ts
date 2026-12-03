import {
  ApplicationListSchema,
  LAB_PAYMENT_WINDOW_MINUTES,
  LabBookingSchema,
  LabConsoleBookingListSchema,
  LabProfileSchema,
  LabTestSchema,
  PHARMACY_PAYMENT_WINDOW_MINUTES,
  type LabBooking,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { AppConfig } from '../src/config/app-config.service';
import { PAYMENT_PROVIDER, PAYMENT_WEBHOOKS, type PaymentWebhooks } from '../src/integrations';
import { DemoPaymentProvider } from '../src/integrations/payment/demo-payment.provider';
import { LabsService } from '../src/labs/labs.service';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.61.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

/** LB-35: paying for lab tests online, with the demo provider and a real database. */
describe('lab booking online payment', () => {
  let app: INestApplication;
  let db: Connection;
  let provider: DemoPaymentProvider;
  let webhooks: PaymentWebhooks;
  let labs: LabsService;
  let adminJar: string[];
  let lab: { jar: string[]; unitId: string; slug: string; cbcId: string; ecgId: string };
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const base = (unitId: string) => `/api/v1/console/workspaces/${unitId}/lab`;
  const stored = (id: string) => db.collection('labBookings').findOne({ _id: new Types.ObjectId(id) });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    provider = app.get<DemoPaymentProvider>(PAYMENT_PROVIDER);
    webhooks = app.get<PaymentWebhooks>(PAYMENT_WEBHOOKS);
    labs = app.get(LabsService);

    const admin = nextEmail('admin');
    await post('console/auth/register', { name: 'Admin', identifier: admin, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier: admin, code: DEMO_CODE }).expect(200);
    await db
      .collection('accounts')
      .updateOne({ email: admin }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    adminJar = cookieJar(await post('console/auth/login', { identifier: admin, password: PASSWORD }).expect(200));

    const owner = nextEmail('labowner');
    await post('console/auth/register', { name: 'Owner', identifier: owner, password: PASSWORD }).expect(201);
    const jar = cookieJar(await post('console/auth/verify', { identifier: owner, code: DEMO_CODE }).expect(200));
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', jar)
      .send({
        applications: [
          {
            kind: 'lab',
            profile: {
              labName: 'Paywell Labs',
              ownerName: 'Asha Rao',
              city: 'Hubballi',
              address: '12 Main Road',
              registrationNumber: 'LAB-901',
              nablAccredited: true,
              homeCollection: true,
              testsOffered: 'CBC, ECG',
              turnaroundHours: 24,
            },
          },
        ],
      })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (await http().get('/api/v1/platform/applications?kind=lab').set('Cookie', adminJar).expect(200)).body,
    );
    const unitId = list.items.find((i) => i.applicant.email === owner)!.id;
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    const test = async (name: string, pricePaise: number) =>
      LabTestSchema.parse(
        (await http().post(`${base(unitId)}/tests`).set('Cookie', jar).send({ name, pricePaise }).expect(201)).body,
      );
    const cbc = await test('CBC', 35000);
    const ecg = await test('ECG', 20000);
    const slug = (await db.collection('labs').findOne({ name: 'Paywell Labs' }))!.slug as string;
    lab = { jar, unitId, slug, cbcId: cbc.id, ecgId: ecg.id };
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await db.dropDatabase();
    await app.close();
  });

  const body = (extra: object = {}) => ({
    testIds: [lab.cbcId, lab.ecgId],
    patientName: 'Ravi Kumar',
    mode: 'lab',
    date: addDays(istDate(), 1),
    window: 'morning',
    recordsConsent: true,
    ...extra,
  });
  async function book(patient: Session, extra: object = {}): Promise<LabBooking> {
    const res = await http()
      .post(`/api/v1/labs/${lab.slug}/bookings`)
      .set('Authorization', patient.auth)
      .send(body({ paymentMethod: 'online', ...extra }))
      .expect(201);
    return LabBookingSchema.parse(res.body);
  }
  const labList = async () =>
    LabConsoleBookingListSchema.parse(
      (await http().get(`${base(lab.unitId)}/bookings`).set('Cookie', lab.jar).expect(200)).body,
    ).items;
  const capture = (orderId: string, amountPaise = 55000) =>
    provider.simulatePayment({ orderId, amountPaise });

  it('the profile offers online payment in demo; the booking waits for payment, unseen by the lab', async () => {
    const profile = LabProfileSchema.parse((await http().get(`/api/v1/labs/${lab.slug}`).expect(200)).body);
    expect(profile.onlinePayment).toBe(true);

    const patient = await login(app);
    // A client-sent total is not part of the request: the amount is the server's.
    await http()
      .post(`/api/v1/labs/${lab.slug}/bookings`)
      .set('Authorization', patient.auth)
      .send(body({ paymentMethod: 'online', totalPaise: 1 }))
      .expect(400);
    const b = await book(patient);
    expect(b.status).toBe('payment_pending');
    expect(b.paymentMethod).toBe('online');
    expect(b.onlinePayment).toMatchObject({ status: 'pending', amountPaise: 55000, paidAt: null });
    expect(b.onlinePayment?.checkout).toMatchObject({ provider: 'demo', amount: 55000, keyId: null });
    expect(b.onlinePayment?.payBy).toBeTruthy();

    expect((await labList()).some((x) => x.id === b.id)).toBe(false);
    await http()
      .post(`${base(lab.unitId)}/bookings/${b.id}/decision`)
      .set('Cookie', lab.jar)
      .send({ decision: 'accept' })
      .expect(404);
    // Not the patient's to cancel or move while unpaid; it simply expires.
    await http().post(`/api/v1/me/lab-bookings/${b.id}/cancel`).set('Authorization', patient.auth).expect(409);
  });

  it('the demo button pays once; the lab then sees a request and cannot record an at-lab payment', async () => {
    const patient = await login(app);
    const b = await book(patient);
    const paid = LabBookingSchema.parse(
      (await http().post(`/api/v1/me/lab-bookings/${b.id}/pay/demo`).set('Authorization', patient.auth).expect(200))
        .body,
    );
    expect(paid.status).toBe('requested');
    expect(paid.onlinePayment).toMatchObject({ status: 'paid', amountPaise: 55000, checkout: null });
    expect(paid.onlinePayment?.paidAt).toBeTruthy();
    const again = LabBookingSchema.parse(
      (await http().post(`/api/v1/me/lab-bookings/${b.id}/pay/demo`).set('Authorization', patient.auth).expect(200))
        .body,
    );
    expect(again.history).toHaveLength(2);
    // LB-37: one ledger entry for the payment, not yet payable to the lab.
    const entries = await db.collection('labLedger').find({ bookingId: new Types.ObjectId(b.id) }).toArray();
    expect(entries.map((e) => [e['type'], e['amountPaise'], e['eligibleAt']])).toEqual([['payment', 55000, null]]);

    const doc = await stored(b.id);
    expect(doc?.['onlinePayment']).toMatchObject({ gateway: 'demo', status: 'paid', amountPaise: 55000 });
    expect(String((doc?.['onlinePayment'] as { paymentId: string }).paymentId)).toMatch(/^demo_pay/);
    // The lab's day to answer starts at the payment.
    expect((doc?.['createdAt'] as Date).getTime()).toBe(
      ((doc?.['onlinePayment'] as { paidAt: Date }).paidAt as Date).getTime(),
    );
    expect(doc?.['requestNotifiedAt']).toBeTruthy();

    const seen = (await labList()).find((x) => x.id === b.id)!;
    expect(seen.status).toBe('requested');
    expect(seen.onlinePayment?.checkout ?? null).toBeNull();
    await http()
      .post(`${base(lab.unitId)}/bookings/${b.id}/decision`)
      .set('Cookie', lab.jar)
      .send({ decision: 'accept' })
      .expect(200);
    await http()
      .put(`${base(lab.unitId)}/bookings/${b.id}/payment`)
      .set('Cookie', lab.jar)
      .send({ amountPaise: 55000, mode: 'cash' })
      .expect(409);
  });

  it('pay at the lab stays as it was: no online payment, the lab records the cash', async () => {
    const patient = await login(app);
    const res = await http()
      .post(`/api/v1/labs/${lab.slug}/bookings`)
      .set('Authorization', patient.auth)
      .send(body())
      .expect(201);
    const b = LabBookingSchema.parse(res.body);
    expect(b).toMatchObject({ status: 'requested', paymentMethod: 'at_lab', onlinePayment: null });
    await http().post(`/api/v1/me/lab-bookings/${b.id}/pay/demo`).set('Authorization', patient.auth).expect(404);
    await http()
      .post(`${base(lab.unitId)}/bookings/${b.id}/decision`)
      .set('Cookie', lab.jar)
      .send({ decision: 'accept' })
      .expect(200);
    await http()
      .put(`${base(lab.unitId)}/bookings/${b.id}/payment`)
      .set('Cookie', lab.jar)
      .send({ amountPaise: 55000, mode: 'cash' })
      .expect(200);
    // LB-37: the lab already has this money; it is never in the ledger.
    expect(await db.collection('labLedger').countDocuments({ bookingId: new Types.ObjectId(b.id) })).toBe(0);
  });

  it('the webhook confirms once, ignores replays and wrong amounts; a failed attempt can be retried', async () => {
    const patient = await login(app);
    const b = await book(patient);
    const first = b.onlinePayment!.checkout!.orderId;

    await webhooks.process(capture(first, 1234).webhook);
    expect((await stored(b.id))?.['status']).toBe('payment_pending');

    // A failed attempt: retry gives a new gateway order and keeps the old one.
    await db
      .collection('labBookings')
      .updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { 'onlinePayment.status': 'failed' } });
    const retried = LabBookingSchema.parse(
      (await http().post(`/api/v1/me/lab-bookings/${b.id}/pay/retry`).set('Authorization', patient.auth).expect(200))
        .body,
    );
    const second = retried.onlinePayment!.checkout!.orderId;
    expect(second).not.toBe(first);
    expect((await stored(b.id))?.['onlinePayment']).toMatchObject({ previousGatewayOrderIds: [first] });

    const real = capture(second);
    await webhooks.process(real.webhook);
    await webhooks.process(real.webhook);
    const doc = await stored(b.id);
    expect(doc?.['status']).toBe('requested');
    expect((doc?.['statusHistory'] as unknown[]).length).toBe(2);

    // The patient's Checkout verify of the same payment changes nothing.
    const verified = LabBookingSchema.parse(
      (
        await http()
          .post(`/api/v1/me/lab-bookings/${b.id}/pay/verify`)
          .set('Authorization', patient.auth)
          .send({
            razorpayOrderId: real.checkout.orderId,
            razorpayPaymentId: real.checkout.paymentId,
            razorpaySignature: real.checkout.signature,
          })
          .expect(200)
      ).body,
    );
    expect(verified.history).toHaveLength(2);
    await http()
      .post(`/api/v1/me/lab-bookings/${b.id}/pay/verify`)
      .set('Authorization', patient.auth)
      .send({ razorpayOrderId: second, razorpayPaymentId: 'pay_x', razorpaySignature: 'bad' })
      .expect(400);
  });

  it('an unpaid booking expires after the pharmacy payment window; a late capture is recorded and refunded, not applied', async () => {
    expect(LAB_PAYMENT_WINDOW_MINUTES).toBe(PHARMACY_PAYMENT_WINDOW_MINUTES);
    const patient = await login(app);
    const b = await book(patient);
    const old = new Date(Date.now() - 16 * 60_000);
    await db.collection('labBookings').updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { createdAt: old } });
    await http().post(`/api/v1/me/lab-bookings/${b.id}/pay/retry`).set('Authorization', patient.auth).expect(409);
    expect(await labs.expireUnpaid()).toBeGreaterThanOrEqual(1);
    expect((await stored(b.id))?.['status']).toBe('expired');

    await webhooks.process(capture(b.onlinePayment!.checkout!.orderId).webhook);
    const doc = await stored(b.id);
    expect(doc?.['status']).toBe('expired');
    // LB-36: the late payment is given back at once.
    expect(doc?.['onlinePayment']).toMatchObject({ status: 'refunded', refundedPaise: 55000 });
    expect(doc?.['requestNotifiedAt'] ?? null).toBeNull();
    // LB-37: the payment and its refund are both in the ledger and cancel out; never payable.
    const entries = await db.collection('labLedger').find({ bookingId: new Types.ObjectId(b.id) }).toArray();
    expect(entries.map((e) => [e['type'], e['amountPaise'], e['eligibleAt']]).sort()).toEqual([
      ['payment', 55000, null],
      ['refund', -55000, null],
    ]);
  });

  it('with the flag off, online payment is refused and pay at the lab still works', async () => {
    const config = app.get(AppConfig);
    const spy = jest.spyOn(config, 'labOnlinePaymentsEnabled', 'get').mockReturnValue(false);
    try {
      const profile = LabProfileSchema.parse((await http().get(`/api/v1/labs/${lab.slug}`).expect(200)).body);
      expect(profile.onlinePayment).toBe(false);
      const patient = await login(app);
      await http()
        .post(`/api/v1/labs/${lab.slug}/bookings`)
        .set('Authorization', patient.auth)
        .send(body({ paymentMethod: 'online' }))
        .expect(400);
      await http()
        .post(`/api/v1/labs/${lab.slug}/bookings`)
        .set('Authorization', patient.auth)
        .send(body({ paymentMethod: 'at_lab' }))
        .expect(201);
    } finally {
      spy.mockRestore();
    }
  });

  it('a saved payment window applies to new bookings only (AD-06)', async () => {
    const patient = await login(app);
    const before = await book(patient);
    await db.collection('platformSettings').insertOne({ key: 'platform', labPaymentWindowMinutes: 30 });
    try {
      const after = await book(patient);
      const minutes = async (b: LabBooking) =>
        (Date.parse(b.onlinePayment!.payBy!) - (await stored(b.id))!['createdAt'].getTime()) / 60_000;
      expect(await minutes(after)).toBe(30);
      const old = LabBookingSchema.parse(
        (await http().get(`/api/v1/me/lab-bookings/${before.id}`).set('Authorization', patient.auth).expect(200)).body,
      );
      expect(await minutes(old)).toBe(LAB_PAYMENT_WINDOW_MINUTES);
    } finally {
      await db.collection('platformSettings').deleteMany({});
    }
  });
});
