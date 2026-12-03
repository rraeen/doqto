import {
  AdminBookingCancelResultSchema,
  AdminBookingPageSchema,
  AdminBookingSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { PAYMENT_PROVIDER, type PaymentProvider, type RefundRequest } from '../src/integrations';
import { PaymentsService } from '../src/payments/payments.service';
import { createTestApp } from './app';

const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextIp = () => `10.78.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const SECRETS = /visitCode|SEALEDCODE|HASHEDCODE|private patient words|fever|evt_secret/;

/** AD-03: doctor bookings for the Doqto team, and a cancel that cannot refund twice. */
describe('admin bookings (AD-03)', () => {
  let app: INestApplication;
  let db: Connection;
  let payments: PaymentsService;
  let refundSpy: jest.SpyInstance;
  let realRefund: PaymentProvider['refund'];
  let support: string[];
  let dispatcher: string[];
  let finance: string[];
  let admin: string[];
  let zoned: string[];

  const http = () => request(app.getHttpServer());
  const B = '/api/v1/platform/bookings';

  async function account(set: Record<string, unknown>) {
    const identifier = `bk${++seq}@example.com`;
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
  const otherDoctor = new Types.ObjectId();
  const patientId = new Types.ObjectId();

  async function seed(
    booking: Record<string, unknown> = {},
    payment: Record<string, unknown> | null = {},
  ) {
    const appointmentId = new Types.ObjectId();
    const paymentId = new Types.ObjectId();
    const n = ++seq;
    const createdAt = new Date('2026-11-10T06:00:00.000Z');
    await db.collection('appointments').insertOne({
      _id: appointmentId,
      doctorId,
      clinicId: north,
      patientUserId: patientId,
      patientName: 'Asha Rao',
      patientPhone: '+919876543210',
      date: '2099-01-12',
      slotStart: new Date(Date.UTC(2099, 0, 12, 4, 0, n)),
      source: 'online',
      status: 'confirmed',
      bookingFee: 1500,
      visitReason: 'fever',
      cancelReason: undefined,
      visitCode: { hash: 'HASHEDCODE', attempts: 0 },
      visitCodeSealed: 'SEALEDCODE',
      statusHistory: [
        { status: 'pending_payment', at: createdAt, by: patientId },
        { status: 'confirmed', at: createdAt, note: 'private patient words' },
      ],
      rescheduleCount: 0,
      isDemo: true,
      createdAt,
      updatedAt: createdAt,
      ...booking,
    });
    if (payment) {
      await db.collection('payments').insertOne({
        _id: paymentId,
        appointmentId,
        patientUserId: patientId,
        amount: 1500,
        currency: 'INR',
        purpose: 'booking_fee',
        gateway: 'demo',
        gatewayOrderId: `demo_order_b${n}`,
        gatewayPaymentId: `demo_pay_b${n}`,
        signatureVerified: true,
        status: 'paid',
        processedEventIds: ['evt_secret'],
        isDemo: true,
        createdAt,
        updatedAt: createdAt,
        ...payment,
      });
    }
    return { id: appointmentId.toHexString(), appointmentId, paymentId };
  }

  const booking = (id: Types.ObjectId) => db.collection('appointments').findOne({ _id: id });
  const paymentOf = (id: Types.ObjectId) => db.collection('payments').findOne({ _id: id });
  const messages = (id: Types.ObjectId) =>
    db.collection('notifications').find({ appointmentId: id }).toArray();
  const callsFor = (paymentId: Types.ObjectId) =>
    refundSpy.mock.calls.filter(
      ([r]) => (r as RefundRequest).idempotencyKey === `refund:${paymentId.toHexString()}`,
    );
  const cancel = (id: string, jar = support, body: object = { reason: 'clinic unreachable' }) =>
    http().post(`${B}/${id}/cancel`).set('Cookie', jar).send(body);
  const get = async (path: string, jar = support) =>
    (await http().get(path).set('Cookie', jar).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    const provider = app.get<PaymentProvider>(PAYMENT_PROVIDER, { strict: false });
    payments = app.get(PaymentsService, { strict: false });
    realRefund = provider.refund.bind(provider);
    refundSpy = jest.spyOn(provider, 'refund');
    await db.collection('doctors').insertMany([
      { _id: doctorId, name: 'Dr Meera Shah', slug: 'meera-shah-b' },
      { _id: otherDoctor, name: 'Dr Anil Roy', slug: 'anil-roy-b' },
    ]);
    await db.collection('users').insertOne({
      _id: patientId,
      phone: '+919876543210',
      language: 'en',
      whatsappOptIn: true,
      status: 'active',
    });
    north = await clinic('411001', 'Pune');
    south = await clinic('226001', 'Lucknow');
    const zoneId = new Types.ObjectId();
    await db
      .collection('zones')
      .insertOne({ _id: zoneId, name: 'Pune', city: 'Pune', pincodes: ['411001'], active: true });
    const all = { mode: 'all', zoneIds: [], shopUnitIds: [] };
    support = await account({ platformRoles: ['support'], platformScope: all });
    dispatcher = await account({ platformRoles: ['dispatcher'], platformScope: all });
    finance = await account({ platformRoles: ['finance'], platformScope: all });
    admin = await account({ platformRoles: ['super_admin'], platformScope: all });
    zoned = await account({
      platformRoles: ['support'],
      platformScope: { mode: 'scoped', zoneIds: [zoneId.toHexString()], shopUnitIds: [] },
    });
  });

  afterEach(async () => {
    refundSpy.mockReset();
    refundSpy.mockImplementation(realRefund);
    for (const c of ['payments', 'appointments', 'notifications', 'adminViewLogs']) {
      await db.collection(c).deleteMany({});
    }
  });

  afterAll(async () => app?.close());

  describe('list and detail', () => {
    it('filters by doctor, status and visit day, with name and phone masked', async () => {
      const a = await seed();
      const b = await seed({ doctorId: otherDoctor, status: 'completed', date: '2099-01-13' });
      const all = AdminBookingPageSchema.parse(await get(B));
      expect(all.total).toBe(2);
      expect(all.items.map((i) => i.id)).toEqual([b.id, a.id]);
      expect(all.doctors.map((d) => d.name)).toEqual(['Dr Anil Roy', 'Dr Meera Shah']);
      expect(all.items[1]).toMatchObject({
        doctorName: 'Dr Meera Shah',
        clinicName: 'Pune Clinic',
        patientName: '**',
      });
      const raw = JSON.stringify(all);
      expect(raw).not.toMatch(/Asha|9876543210/);
      expect(raw).not.toMatch(SECRETS);
      const only = async (q: string) =>
        AdminBookingPageSchema.parse(await get(`${B}?${q}`)).items.map((i) => i.id);
      expect(await only(`doctorId=${otherDoctor}`)).toEqual([b.id]);
      expect(await only('status=confirmed')).toEqual([a.id]);
      expect(await only('day=2099-01-13')).toEqual([b.id]);
      const first = AdminBookingPageSchema.parse(await get(`${B}?limit=1`));
      expect(await only(`limit=1&cursor=${first.nextCursor}`)).toEqual([a.id]);
      await http().get(`${B}?day=today`).set('Cookie', support).expect(400);
      await http().get(`${B}?status=lost`).set('Cookie', support).expect(400);
    });

    it('shows history and payment state, and no codes, reasons or gateway references', async () => {
      const row = await seed();
      const body = await get(`${B}/${row.id}`);
      const detail = AdminBookingSchema.parse(body);
      expect(detail.history.map((h) => [h.status, h.actor])).toEqual([
        ['pending_payment', 'patient'],
        ['confirmed', 'system'],
      ]);
      expect(detail.payment).toEqual({
        id: null,
        status: 'paid',
        owed: false,
        amountPaise: 1500,
        refund: null,
      });
      expect(detail.cancellable).toBe(true);
      const raw = JSON.stringify(body);
      expect(raw).not.toMatch(SECRETS);
      expect(raw).not.toMatch(/demo_pay|demo_order|Asha|9876543210/);
      // Only someone who may open the payments screen is given the link to it.
      expect(AdminBookingSchema.parse(await get(`${B}/${row.id}`, admin)).payment!.id).toBe(
        row.paymentId.toHexString(),
      );
      await http().get(`${B}/${new Types.ObjectId()}`).set('Cookie', support).expect(404);
      await http().get(`${B}/nonsense`).set('Cookie', support).expect(404);
    });

    it('reveals name and phone only to a role that may, and logs each reveal', async () => {
      const row = await seed();
      const shown = AdminBookingSchema.parse(
        await get(`${B}/${row.id}?reveal=phone&reveal=name`),
      );
      expect(shown).toMatchObject({ patientName: 'Asha Rao', patientPhone: '+919876543210' });
      const logs = await db.collection('adminViewLogs').find({ orderId: row.id }).toArray();
      expect(logs.map((l) => [l.subject, l.field]).sort()).toEqual([
        ['appointment', 'name'],
        ['appointment', 'phone'],
      ]);
      const denied = AdminBookingSchema.parse(
        await get(`${B}/${row.id}?reveal=phone`, dispatcher),
      );
      expect(denied.patientPhone).not.toContain('987654');
      expect(denied.revealable).toEqual([]);
      expect(await db.collection('adminViewLogs').countDocuments({})).toBe(2);
    });

    it('needs orders.read to look and orders.cancel to cancel', async () => {
      const row = await seed();
      await http().get(B).expect(401);
      await http().get(B).set('Cookie', finance).expect(403);
      await http().get(`${B}/${row.id}`).set('Cookie', finance).expect(403);
      await cancel(row.id, finance).expect(403);
      await cancel(row.id, dispatcher).expect(403);
      expect(AdminBookingSchema.parse(await get(`${B}/${row.id}`, dispatcher)).cancellable).toBe(
        false,
      );
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('shows a zone-limited person only bookings at clinics in their zones', async () => {
      const mine = await seed();
      const other = await seed({ clinicId: south, doctorId: otherDoctor });
      const page = AdminBookingPageSchema.parse(await get(B, zoned));
      expect(page.items.map((i) => i.id)).toEqual([mine.id]);
      expect(page.doctors.map((d) => d.name)).toEqual(['Dr Meera Shah']);
      expect(page.total).toBe(1);
      await http().get(`${B}/${other.id}?reveal=phone`).set('Cookie', zoned).expect(404);
      await cancel(other.id, zoned).expect(404);
      expect(refundSpy).not.toHaveBeenCalled();
      expect((await booking(other.appointmentId))!.status).toBe('confirmed');
    });
  });

  describe('cancelling a stuck booking', () => {
    it('cancels, refunds the fee in full, tells the patient and audits the reason', async () => {
      const row = await seed();
      const body = (await cancel(row.id).expect(200)).body;
      const out = AdminBookingCancelResultSchema.parse(body);
      expect(out).toMatchObject({ outcome: 'cancelled', refund: 'refunded', patientTold: true });
      expect(out.booking).toMatchObject({ status: 'cancelled_by_clinic', cancellable: false });
      expect(out.booking.history.at(-1)).toMatchObject({ actor: 'doqto' });
      expect(JSON.stringify(body)).not.toMatch(SECRETS);
      expect(callsFor(row.paymentId)).toHaveLength(1);
      expect(callsFor(row.paymentId)[0]![0]).toMatchObject({ amountPaise: 1500 });
      const stored = (await booking(row.appointmentId))!;
      expect(stored.visitCode).toBeUndefined();
      expect(stored.visitCodeSealed).toBeUndefined();
      expect((await paymentOf(row.paymentId))!.status).toBe('refunded');
      const sent = await messages(row.appointmentId);
      expect(sent.map((m) => m.template)).toEqual(['appointment_cancelled_by_clinic']);
      const audit = await db
        .collection('auditLogs')
        .find({ entityId: row.appointmentId })
        .toArray();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'booking.cancel',
        after: { reason: 'clinic unreachable' },
      });
    });

    it('needs a reason and takes no amount', async () => {
      const row = await seed();
      await cancel(row.id, support, {}).expect(400);
      await cancel(row.id, support, { reason: '  ' }).expect(400);
      await cancel(row.id, support, { reason: 'stuck', amountPaise: 9000 }).expect(400);
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('a second press refunds nothing more and sends no second message', async () => {
      const row = await seed();
      await cancel(row.id).expect(200);
      const again = AdminBookingCancelResultSchema.parse((await cancel(row.id).expect(200)).body);
      expect(again).toMatchObject({ outcome: 'already_cancelled', refund: 'refunded' });
      expect(callsFor(row.paymentId)).toHaveLength(1);
      expect(await messages(row.appointmentId)).toHaveLength(1);
    });

    it('presses while the gateway is busy, and the refund job, call the gateway once', async () => {
      const row = await seed();
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let started!: () => void;
      const calling = new Promise<void>((r) => (started = r));
      refundSpy.mockImplementation(async (r: RefundRequest) => {
        started();
        await gate;
        return realRefund(r);
      });
      const first = cancel(row.id).then((r) => r);
      await calling;
      const [second, third, job] = await Promise.all([
        cancel(row.id).then((r) => r),
        cancel(row.id).then((r) => r),
        payments.retryOwedRefunds(),
      ]);
      for (const res of [second, third]) {
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ outcome: 'already_cancelled', refund: 'owed' });
      }
      expect(job).toBe(0);
      release();
      expect((await first).body.refund).toBe('refunded');
      expect(callsFor(row.paymentId)).toHaveLength(1);
      expect(await messages(row.appointmentId)).toHaveLength(1);
    });

    it('many presses at the same moment cancel and refund once', async () => {
      const row = await seed();
      const all = await Promise.all(
        Array.from({ length: 6 }, () => cancel(row.id).then((r) => r)),
      );
      expect(all.filter((r) => r.body.outcome === 'cancelled')).toHaveLength(1);
      expect(callsFor(row.paymentId)).toHaveLength(1);
      expect(await messages(row.appointmentId)).toHaveLength(1);
    });

    it('a gateway failure keeps the booking cancelled with the refund owed', async () => {
      const row = await seed();
      refundSpy.mockRejectedValueOnce(new Error('gateway down'));
      const out = AdminBookingCancelResultSchema.parse((await cancel(row.id).expect(200)).body);
      expect(out).toMatchObject({ outcome: 'cancelled', refund: 'owed' });
      expect(out.booking.payment).toMatchObject({ owed: true, status: 'refund_pending' });
    });

    it('finishes the refund if the first press stopped right after cancelling', async () => {
      const row = await seed({
        status: 'cancelled_by_clinic',
        statusHistory: [{ status: 'cancelled_by_clinic', at: new Date(), note: 'cancelled by Doqto' }],
      });
      expect(AdminBookingSchema.parse(await get(`${B}/${row.id}`)).cancellable).toBe(true);
      const out = AdminBookingCancelResultSchema.parse((await cancel(row.id).expect(200)).body);
      expect(out).toMatchObject({ outcome: 'already_cancelled', refund: 'refunded' });
      expect(callsFor(row.paymentId)).toHaveLength(1);
      expect(await messages(row.appointmentId)).toHaveLength(1);
    });

    it('cancels an unpaid or walk-in booking without a refund or a refund message', async () => {
      const unpaid = await seed(
        { status: 'pending_payment' },
        { status: 'created', gatewayPaymentId: undefined },
      );
      const manual = await seed({ source: 'phone_manual' }, null);
      for (const row of [unpaid, manual]) {
        const out = AdminBookingCancelResultSchema.parse((await cancel(row.id).expect(200)).body);
        expect(out).toMatchObject({ outcome: 'cancelled', refund: 'none', patientTold: false });
        expect(await messages(row.appointmentId)).toHaveLength(0);
      }
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('refuses bookings that are not upcoming or were closed another way', async () => {
      const rows = [
        await seed({ date: '2020-01-01' }),
        await seed({ status: 'checked_in' }),
        await seed({ status: 'completed' }),
        await seed({ status: 'cancelled_by_patient' }),
        await seed({ status: 'cancelled_by_clinic' }),
      ];
      for (const row of rows) {
        await cancel(row.id).expect(409);
        expect(AdminBookingSchema.parse(await get(`${B}/${row.id}`)).cancellable).toBe(false);
      }
      expect(refundSpy).not.toHaveBeenCalled();
      expect(await db.collection('notifications').countDocuments({})).toBe(0);
    });
  });
});
