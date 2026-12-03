import {
  ApplicationListSchema,
  DELETE_CONFIRM_WORD,
  LabAdminBookingSchema,
  LabBookingSchema,
  LabTestSchema,
  type LabBooking,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { PAYMENT_PROVIDER, PAYMENT_WEBHOOKS, type PaymentWebhooks } from '../src/integrations';
import { DemoPaymentProvider } from '../src/integrations/payment/demo-payment.provider';
import { LabPaymentsService } from '../src/labs/lab-payments.service';
import { LabRefundService } from '../src/labs/lab-refund.service';
import { LabsService } from '../src/labs/labs.service';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const TOTAL = 55000;
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.62.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

/** LB-36: paid lab bookings that end before collection are refunded in full, once. */
describe('lab booking refunds', () => {
  let app: INestApplication;
  let db: Connection;
  let provider: DemoPaymentProvider;
  let webhooks: PaymentWebhooks;
  let labs: LabsService;
  let refunds: LabRefundService;
  let adminJar: string[];
  let lab: { jar: string[]; unitId: string; slug: string; cbcId: string; ecgId: string };
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const base = (unitId: string) => `/api/v1/console/workspaces/${unitId}/lab`;
  const stored = (id: string) => db.collection('labBookings').findOne({ _id: new Types.ObjectId(id) });
  const payOf = async (id: string) => (await stored(id))?.['onlinePayment'] as Record<string, unknown>;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    provider = app.get<DemoPaymentProvider>(PAYMENT_PROVIDER);
    webhooks = app.get<PaymentWebhooks>(PAYMENT_WEBHOOKS);
    labs = app.get(LabsService);
    refunds = app.get(LabRefundService);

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
              labName: 'Refundwell Labs',
              ownerName: 'Asha Rao',
              city: 'Hubballi',
              address: '12 Main Road',
              registrationNumber: 'LAB-902',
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
    const slug = (await db.collection('labs').findOne({ name: 'Refundwell Labs' }))!.slug as string;
    lab = { jar, unitId, slug, cbcId: cbc.id, ecgId: ecg.id };
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  async function book(patient: Session): Promise<LabBooking> {
    const res = await http()
      .post(`/api/v1/labs/${lab.slug}/bookings`)
      .set('Authorization', patient.auth)
      .send({
        testIds: [lab.cbcId, lab.ecgId],
        patientName: 'Ravi Kumar',
        mode: 'lab',
        date: addDays(istDate(), 1),
        window: 'morning',
        recordsConsent: true,
        paymentMethod: 'online',
      })
      .expect(201);
    return LabBookingSchema.parse(res.body);
  }
  /** A booking the patient has paid: the lab now sees a request. */
  async function paid(patient: Session): Promise<LabBooking> {
    const b = await book(patient);
    await webhooks.process(provider.simulatePayment({ orderId: b.onlinePayment!.checkout!.orderId, amountPaise: TOTAL }).webhook);
    expect((await stored(b.id))?.['status']).toBe('requested');
    return b;
  }
  const decide = (id: string, decision: 'accept' | 'reject') =>
    http()
      .post(`${base(lab.unitId)}/bookings/${id}/decision`)
      .set('Cookie', lab.jar)
      .send(decision === 'reject' ? { decision, reason: 'Test not available' } : { decision });
  const mine = async (patient: Session, id: string) =>
    LabBookingSchema.parse(
      (await http().get(`/api/v1/me/lab-bookings/${id}`).set('Authorization', patient.auth).expect(200)).body,
    );
  const refundAudits = (id: string) =>
    db.collection('auditLogs').find({ entityId: new Types.ObjectId(id), action: { $regex: '^lab\\.booking\\.refund' } }).toArray();

  it('a lab rejection refunds the whole payment once; the patient and Doqto support see it', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    const spy = jest.spyOn(provider, 'refund');
    await decide(b.id, 'reject').expect(200);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({ amountPaise: TOTAL, idempotencyKey: `lab-refund:${b.id}:full` });
    expect(await payOf(b.id)).toMatchObject({ status: 'refunded', refundedPaise: TOTAL, refundRequestedPaise: TOTAL });

    const seen = await mine(patient, b.id);
    expect(seen.status).toBe('rejected');
    expect(seen.onlinePayment).toMatchObject({
      status: 'refunded',
      refund: { status: 'processed', amountPaise: TOTAL, reason: 'rejected' },
    });
    expect(seen.onlinePayment?.refund?.processedAt).toBeTruthy();

    // Asking again changes nothing and never reaches the gateway twice.
    expect(await refunds.refundWhole(b.id, 'rejected')).toMatchObject({ status: 'processed', amountPaise: TOTAL });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await payOf(b.id)).toMatchObject({ refundedPaise: TOTAL });

    const audits = await refundAudits(b.id);
    expect(audits.map((a) => a.action)).toEqual(['lab.booking.refund']);
    expect(audits[0]?.['after']).toMatchObject({ reason: 'rejected', amountPaise: TOTAL, to: 'refunded' });

    const admin = LabAdminBookingSchema.parse(
      (await http().get(`/api/v1/platform/lab-bookings/${b.id}`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(admin.onlinePayment).toMatchObject({
      status: 'refunded',
      amountPaise: TOTAL,
      refund: { status: 'processed', amountPaise: TOTAL, reason: 'rejected' },
    });
  });

  it('a request the lab never answers expires with a full refund', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    await db
      .collection('labBookings')
      .updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    await labs.expireDue();
    expect((await stored(b.id))?.['status']).toBe('expired');
    expect((await mine(patient, b.id)).onlinePayment).toMatchObject({
      status: 'refunded',
      refund: { status: 'processed', amountPaise: TOTAL, reason: 'expired' },
    });
  });

  it('a patient cancel before collection refunds in full; a no_show is not refunded automatically', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    await decide(b.id, 'accept').expect(200);
    await http().post(`/api/v1/me/lab-bookings/${b.id}/cancel`).set('Authorization', patient.auth).expect(200);
    expect(await mine(patient, b.id)).toMatchObject({
      status: 'cancelled_by_patient',
      onlinePayment: { status: 'refunded', refund: { amountPaise: TOTAL, reason: 'cancelled_by_patient' } },
    });

    const other = await paid(await login(app));
    await decide(other.id, 'accept').expect(200);
    const spy = jest.spyOn(provider, 'refund');
    await http()
      .post(`${base(lab.unitId)}/bookings/${other.id}/progress`)
      .set('Cookie', lab.jar)
      .send({ step: 'no_show', reason: 'Address not found' })
      .expect(200);
    expect(spy).not.toHaveBeenCalled();
    expect(await payOf(other.id)).toMatchObject({ status: 'paid' });
  });

  it('a payment that arrives after an unpaid booking expired is given back', async () => {
    const patient = await login(app);
    const b = await book(patient);
    await db
      .collection('labBookings')
      .updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    await labs.expireUnpaid();
    await webhooks.process(provider.simulatePayment({ orderId: b.onlinePayment!.checkout!.orderId, amountPaise: TOTAL }).webhook);
    const doc = await stored(b.id);
    expect(doc?.['status']).toBe('expired');
    expect(doc?.['onlinePayment']).toMatchObject({ status: 'refunded', refundedPaise: TOTAL });
    expect((await mine(patient, b.id)).onlinePayment?.refund).toMatchObject({ reason: 'late_payment' });
  });

  it('a gateway failure never blocks the rejection; the job retries, and deletion waits for the refund', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    jest.spyOn(provider, 'refund').mockRejectedValueOnce(new Error('gateway down'));
    await decide(b.id, 'reject').expect(200);
    expect((await stored(b.id))?.['status']).toBe('rejected');
    const owed = await payOf(b.id);
    expect(owed).toMatchObject({ status: 'refund_pending', refundRequestedPaise: TOTAL });
    expect(owed['refundedPaise'] ?? 0).toBe(0);
    expect((await mine(patient, b.id)).onlinePayment).toMatchObject({
      status: 'refund_pending',
      refund: { status: 'pending', amountPaise: TOTAL, processedAt: null },
    });

    // The money is owed: the account cannot be deleted until it is back.
    await http()
      .delete('/api/v1/me')
      .set('Authorization', patient.auth)
      .send({ confirm: DELETE_CONFIRM_WORD })
      .expect(409);

    expect(await refunds.retryOwed()).toBeGreaterThanOrEqual(1);
    expect(await payOf(b.id)).toMatchObject({ status: 'refunded', refundedPaise: TOTAL });
    expect(await refunds.retryOwed()).toBe(0);
  });

  it('a refund the gateway confirms later is finished by the refund webhook, once', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    jest.spyOn(provider, 'refund').mockResolvedValueOnce({ refundId: 'rfnd_lab_1', status: 'pending', amountPaise: TOTAL });
    await decide(b.id, 'reject').expect(200);
    const before = await payOf(b.id);
    expect(before).toMatchObject({ status: 'refund_pending' });
    expect(before['refundedPaise'] ?? 0).toBe(0);

    const event = {
      type: 'refund.processed' as const,
      eventId: 'evt_lab_rf_1',
      paymentId: before['paymentId'] as string,
      refundId: 'rfnd_lab_1',
      amountPaise: TOTAL,
      at: new Date(),
    };
    const payments = app.get(LabPaymentsService);
    await payments.handle(event);
    await payments.handle(event);
    expect(await payOf(b.id)).toMatchObject({ status: 'refunded', refundedPaise: TOTAL });
    expect((await mine(patient, b.id)).onlinePayment?.refund).toMatchObject({ status: 'processed' });
    const audits = await refundAudits(b.id);
    expect(audits.map((a) => a.action).sort()).toEqual(['lab.booking.refund', 'lab.booking.refund_processed']);
  });

  it('two refunds at once never add up to more than was paid', async () => {
    const patient = await login(app);
    const b = await paid(patient);
    await db
      .collection('labBookings')
      .updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { status: 'rejected' } });
    const spy = jest.spyOn(provider, 'refund');
    await Promise.all([refunds.refundWhole(b.id, 'rejected'), refunds.refundWhole(b.id, 'rejected')]);
    expect(spy).toHaveBeenCalledTimes(1);
    const pay = await payOf(b.id);
    expect(pay).toMatchObject({ refundedPaise: TOTAL, refundRequestedPaise: TOTAL });
    expect((pay['refunds'] as unknown[]).length).toBe(1);
  });
});
