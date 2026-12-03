import {
  AdminPaymentDetailSchema,
  AdminPaymentPageSchema,
  AdminRefundRetryResultSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { RefundRequests } from '../src/appointments/refund-requests.service';
import { PAYMENT_PROVIDER, type PaymentProvider, type RefundRequest } from '../src/integrations';
import { PaymentsService } from '../src/payments/payments.service';
import { createTestApp } from './app';

const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextIp = () => `10.77.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

/** AD-04: appointment payments and refunds for the Doqto team, and no way to refund twice. */
describe('admin payments (AD-04)', () => {
  let app: INestApplication;
  let db: Connection;
  let provider: PaymentProvider;
  let payments: PaymentsService;
  let refunds: RefundRequests;
  let refundSpy: jest.SpyInstance;
  let realRefund: PaymentProvider['refund'];
  let finance: string[];
  let reader: string[];
  let analyst: string[];
  let zoned: string[];

  const http = () => request(app.getHttpServer());
  const P = '/api/v1/platform/payments';

  async function account(set: Record<string, unknown>) {
    const identifier = `pay${++seq}@example.com`;
    const post = (path: string, body: object) =>
      http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
    await post('console/auth/register', {
      name: 'Team Person',
      identifier,
      password: PASSWORD,
    }).expect(201);
    await post('console/auth/verify', { identifier, code: '123456' }).expect(200);
    await db
      .collection('accounts')
      .updateOne({ email: identifier }, { $set: { totpConfirmedAt: new Date(), ...set } });
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
    return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
  }

  async function clinic(pincode: string, city: string) {
    const _id = new Types.ObjectId();
    await db.collection('clinics').insertOne({
      _id,
      name: `${city} Clinic`,
      address: { line1: '1 Road', city, state: 'UP', pincode },
      doctorIds: [],
      staffUserIds: [],
    });
    return _id;
  }

  let north: Types.ObjectId;
  let south: Types.ObjectId;
  const doctorId = new Types.ObjectId();

  /** One appointment and its payment, written straight to the database. */
  async function seed(
    payment: Record<string, unknown> = {},
    at: { clinicId?: Types.ObjectId; createdAt?: Date } = {},
  ) {
    const appointmentId = new Types.ObjectId();
    const paymentId = new Types.ObjectId();
    const createdAt = at.createdAt ?? new Date('2026-11-10T06:00:00.000Z');
    const n = ++seq;
    await db.collection('appointments').insertOne({
      _id: appointmentId,
      doctorId,
      clinicId: at.clinicId ?? north,
      patientUserId: new Types.ObjectId(),
      patientName: 'Asha Rao',
      patientPhone: '+919876543210',
      date: '2026-11-12',
      source: 'online',
      status: 'cancelled_by_clinic',
      statusHistory: [],
      isDemo: true,
    });
    await db.collection('payments').insertOne({
      _id: paymentId,
      appointmentId,
      patientUserId: new Types.ObjectId(),
      amount: 1500,
      currency: 'INR',
      purpose: 'booking_fee',
      gateway: 'demo',
      gatewayOrderId: `demo_order_t${n}`,
      gatewayPaymentId: `demo_pay_t${n}`,
      signatureVerified: true,
      status: 'paid',
      processedEventIds: ['evt_secret'],
      isDemo: true,
      createdAt,
      updatedAt: createdAt,
      ...payment,
    });
    return { id: paymentId.toHexString(), paymentId, appointmentId };
  }
  const owed = (extra: Record<string, unknown> = {}, at: Parameters<typeof seed>[1] = {}) =>
    seed({ status: 'refund_pending', refundOwedReason: 'clinic_cancelled', ...extra }, at);

  const stored = (id: Types.ObjectId) => db.collection('payments').findOne({ _id: id });
  const callsFor = (id: string) =>
    refundSpy.mock.calls.filter(([r]) => (r as RefundRequest).idempotencyKey === `refund:${id}`);
  const retry = (id: string, jar = finance, body: object = { reason: 'gateway was down' }) =>
    http().post(`/api/v1/platform/payments/${id}/retry-refund`).set('Cookie', jar).send(body);

  /** Holds every gateway refund until `release()`, so other callers arrive while it is in flight. */
  function slowGateway() {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const first = new Promise<void>((r) => (started = r));
    refundSpy.mockImplementation(async (r: RefundRequest) => {
      started();
      await gate;
      return realRefund(r);
    });
    return { release, first };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    provider = app.get<PaymentProvider>(PAYMENT_PROVIDER, { strict: false });
    payments = app.get(PaymentsService, { strict: false });
    refunds = app.get(RefundRequests, { strict: false });
    realRefund = provider.refund.bind(provider);
    refundSpy = jest.spyOn(provider, 'refund');
    await db
      .collection('doctors')
      .insertOne({ _id: doctorId, name: 'Dr Meera Shah', slug: 'meera-shah-t' });
    north = await clinic('411001', 'Pune');
    south = await clinic('226001', 'Lucknow');
    const zoneId = new Types.ObjectId();
    await db
      .collection('zones')
      .insertOne({ _id: zoneId, name: 'Pune', city: 'Pune', pincodes: ['411001'], active: true });
    const all = { mode: 'all', zoneIds: [], shopUnitIds: [] };
    finance = await account({ platformRoles: ['finance'], platformScope: all });
    // `moderator` has neither payment permission; `analyst` neither.
    analyst = await account({ platformRoles: ['analyst'], platformScope: all });
    reader = await account({ platformRoles: ['moderator'], platformScope: all });
    zoned = await account({
      platformRoles: ['finance'],
      platformScope: { mode: 'scoped', zoneIds: [zoneId.toHexString()], shopUnitIds: [] },
    });
  });

  afterEach(async () => {
    refundSpy.mockReset();
    refundSpy.mockImplementation(realRefund);
    await db.collection('payments').deleteMany({});
    await db.collection('appointments').deleteMany({});
  });

  afterAll(async () => app?.close());

  describe('list and detail', () => {
    it('puts owed refunds first, then newest, with totals over the whole filter', async () => {
      const paid = await seed({}, { createdAt: new Date('2026-11-11T06:00:00.000Z') });
      const refunded = await seed(
        {
          status: 'refunded',
          refund: { id: 'rfnd_1', amount: 1500, reason: 'patient_cancel', at: new Date() },
        },
        { createdAt: new Date('2026-11-12T06:00:00.000Z') },
      );
      const atGateway = await seed({
        status: 'refund_pending',
        refund: { id: 'rfnd_2', amount: 1500, reason: 'patient_cancel', at: new Date() },
      });
      await seed({ status: 'created', gatewayPaymentId: `none_${seq}`, amount: 900 });
      const old = await owed({}, { createdAt: new Date('2026-10-01T06:00:00.000Z') });

      const res = await http().get(`${P}?limit=2`).set('Cookie', finance).expect(200);
      const page = AdminPaymentPageSchema.parse(res.body);
      expect(page.items.map((i) => i.id)).toEqual([old.id, refunded.id]);
      expect(page.items[0]).toMatchObject({
        owed: true,
        status: 'refund_pending',
        doctorName: 'Dr Meera Shah',
        clinicName: 'Pune Clinic',
      });
      expect(page.totals).toEqual({
        count: 5,
        collectedPaise: 6000,
        refundedPaise: 1500,
        refundAtGatewayPaise: 1500,
        owedPaise: 1500,
        owedCount: 1,
      });
      const next = AdminPaymentPageSchema.parse(
        (
          await http()
            .get(`${P}?limit=2&cursor=${page.nextCursor}`)
            .set('Cookie', finance)
            .expect(200)
        ).body,
      );
      expect(next.items.map((i) => i.id)[0]).toBe(paid.id);
      expect(next.items.map((i) => i.id)).not.toContain(old.id);
      expect(atGateway.id).toBeTruthy();
      expect(JSON.stringify(res.body)).not.toMatch(/Asha|9876543210|evt_secret/);
    });

    it('filters by status and by the IST day the payment was made', async () => {
      // 2026-11-20 19:00Z is 21 November in India.
      const late = await seed({}, { createdAt: new Date('2026-11-20T19:00:00.000Z') });
      await seed({}, { createdAt: new Date('2026-11-20T10:00:00.000Z') });
      await owed({}, { createdAt: new Date('2026-11-21T05:00:00.000Z') });
      const get = async (q: string) =>
        AdminPaymentPageSchema.parse(
          (await http().get(`${P}?${q}`).set('Cookie', finance).expect(200)).body,
        );
      const day = await get('day=2026-11-21&status=paid');
      expect(day.items.map((i) => i.id)).toEqual([late.id]);
      expect(day.totals).toMatchObject({ count: 1, collectedPaise: 1500, owedCount: 0 });
      expect((await get('day=2026-11-21')).totals.count).toBe(2);
      await http().get(`${P}?day=yesterday`).set('Cookie', finance).expect(400);
      await http().get(`${P}?status=lost`).set('Cookie', finance).expect(400);
    });

    it('shows gateway references and the refund, without patient details', async () => {
      const row = await owed();
      const res = await http().get(`${P}/${row.id}`).set('Cookie', finance).expect(200);
      const detail = AdminPaymentDetailSchema.parse(res.body);
      expect(detail).toMatchObject({
        gateway: 'demo',
        gatewayPaymentId: expect.stringMatching(/^demo_pay_/),
        owed: true,
        retryable: true,
        retryInProgress: false,
        refundOwedReason: 'clinic_cancelled',
        refund: null,
        appointmentDate: '2026-11-12',
      });
      expect(JSON.stringify(res.body)).not.toMatch(/Asha|9876543210|evt_secret|patient/i);
      await http().get(`${P}/${new Types.ObjectId()}`).set('Cookie', finance).expect(404);
      await http().get(`${P}/nonsense`).set('Cookie', finance).expect(404);
    });

    it('needs payments.read to look and settlements.manage to retry', async () => {
      const row = await owed();
      await http().get(P).expect(401);
      for (const jar of [analyst, reader]) {
        await http().get(P).set('Cookie', jar).expect(403);
        await http().get(`${P}/${row.id}`).set('Cookie', jar).expect(403);
        await retry(row.id, jar).expect(403);
      }
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('shows a zone-limited person only payments for clinics in their zones', async () => {
      const mine = await owed({}, { clinicId: north });
      const other = await owed({}, { clinicId: south });
      const page = AdminPaymentPageSchema.parse(
        (await http().get(P).set('Cookie', zoned).expect(200)).body,
      );
      expect(page.items.map((i) => i.id)).toEqual([mine.id]);
      expect(page.totals).toMatchObject({ count: 1, owedPaise: 1500 });
      await http().get(`${P}/${other.id}`).set('Cookie', zoned).expect(404);
      await retry(other.id, zoned).expect(404);
      expect(refundSpy).not.toHaveBeenCalled();
    });
  });

  describe('retrying an owed refund', () => {
    it('refunds the amount paid once, and writes an audit row with the reason', async () => {
      const row = await owed();
      const res = await retry(row.id).expect(200);
      const out = AdminRefundRetryResultSchema.parse(res.body);
      expect(out.outcome).toBe('refunded');
      expect(out.payment).toMatchObject({ status: 'refunded', retryable: false, owed: false });
      expect(out.payment.refund).toMatchObject({ amountPaise: 1500 });
      expect(callsFor(row.id)).toHaveLength(1);
      expect(callsFor(row.id)[0]![0]).toMatchObject({ amountPaise: 1500 });
      expect((await stored(row.paymentId))!.refundClaimedAt).toBeUndefined();
      const audit = await db.collection('auditLogs').find({ entityId: row.paymentId }).toArray();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'payment.refund.retry',
        entity: 'payments',
        after: { reason: 'gateway was down', amountPaise: 1500 },
      });
    });

    it('needs a reason', async () => {
      const row = await owed();
      await retry(row.id, finance, {}).expect(400);
      await retry(row.id, finance, { reason: '  ' }).expect(400);
      await retry(row.id, finance, { reason: 'ok then', amountPaise: 5000 }).expect(400);
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('a second press after success changes nothing', async () => {
      const row = await owed();
      await retry(row.id).expect(200);
      const again = AdminRefundRetryResultSchema.parse((await retry(row.id).expect(200)).body);
      expect(again.outcome).toBe('already_requested');
      expect(callsFor(row.id)).toHaveLength(1);
    });

    it('never starts a refund that is not owed', async () => {
      const paid = await seed();
      await retry(paid.id).expect(409);
      expect(refundSpy).not.toHaveBeenCalled();
      expect((await stored(paid.paymentId))!.status).toBe('paid');
    });

    it('presses, the job and the clinic side arriving together call the gateway once', async () => {
      const row = await owed();
      const gateway = slowGateway();
      const first = retry(row.id).then((r) => r);
      await gateway.first;
      const others = await Promise.all([
        retry(row.id).then((r) => r),
        retry(row.id).then((r) => r),
        payments.retryOwedRefunds(),
        refunds.clinicCancelled({ _id: row.appointmentId, doctorId }),
      ]);
      for (const res of others.slice(0, 2) as request.Response[]) {
        expect(res.status).toBe(200);
        expect(res.body.outcome).toBe('in_progress');
        expect(res.body.payment).toMatchObject({ retryable: false, retryInProgress: true });
      }
      expect(others[2]).toBe(0);
      gateway.release();
      expect((await first).body.outcome).toBe('refunded');
      expect(callsFor(row.id)).toHaveLength(1);
      expect((await stored(row.paymentId))!.refund.amount).toBe(1500);
    });

    it('many callers released at the same moment still refund once', async () => {
      const row = await owed();
      await Promise.all([
        ...Array.from({ length: 5 }, () => retry(row.id).then((r) => r)),
        payments.retryOwedRefunds(),
        payments.retryOwedRefunds(),
      ]);
      expect(callsFor(row.id)).toHaveLength(1);
      expect((await stored(row.paymentId))!.status).toBe('refunded');
    });

    it('a first refund of a paid booking is also claimed before the gateway is called', async () => {
      const row = await seed();
      const gateway = slowGateway();
      const a = { _id: row.appointmentId, doctorId };
      const first = payments.refundPayment(a, 'patient_cancel');
      await gateway.first;
      // The debt is on record while the call is in flight, so a crash now is picked up by the job.
      expect(await stored(row.paymentId)).toMatchObject({
        status: 'refund_pending',
        refundOwedReason: 'patient_cancel',
      });
      expect(await payments.refundPayment(a, 'clinic_cancelled')).toBeNull();
      gateway.release();
      expect(await first).toEqual({ amount: 1500 });
      expect(callsFor(row.id)).toHaveLength(1);
    });

    it('a gateway failure leaves the refund owed and the next press can try again', async () => {
      const row = await owed();
      refundSpy.mockRejectedValueOnce(new Error('gateway down'));
      const failed = AdminRefundRetryResultSchema.parse((await retry(row.id).expect(200)).body);
      expect(failed.outcome).toBe('failed');
      expect(failed.payment).toMatchObject({ owed: true, retryable: true });
      const ok = AdminRefundRetryResultSchema.parse((await retry(row.id).expect(200)).body);
      expect(ok.outcome).toBe('refunded');
      const calls = callsFor(row.id);
      expect(calls).toHaveLength(2);
      // The same key both times, so a gateway that did act the first time answers with that refund.
      expect(calls[0]![0]).toEqual(calls[1]![0]);
    });

    it('a refund the gateway is still processing is not asked for again', async () => {
      const row = await owed();
      refundSpy.mockResolvedValueOnce({
        refundId: 'rfnd_slow',
        status: 'pending',
        amountPaise: 1500,
      });
      expect((await retry(row.id).expect(200)).body.outcome).toBe('pending');
      expect((await retry(row.id).expect(200)).body.outcome).toBe('already_requested');
      await payments.retryOwedRefunds();
      expect(callsFor(row.id)).toHaveLength(1);
    });

    it('a claim left by a crashed process blocks until it is old, then reuses the same key', async () => {
      const fresh = await owed({ refundClaimedAt: new Date() });
      expect((await retry(fresh.id).expect(200)).body.outcome).toBe('in_progress');
      expect(callsFor(fresh.id)).toHaveLength(0);
      const stale = await owed({ refundClaimedAt: new Date(Date.now() - 60 * 60_000) });
      expect((await retry(stale.id).expect(200)).body.outcome).toBe('refunded');
      expect(callsFor(stale.id)).toHaveLength(1);
    });
  });
});
