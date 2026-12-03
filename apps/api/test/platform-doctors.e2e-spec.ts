import {
  ApiErrorSchema,
  PlatformDoctorListSchema,
  PlatformDoctorSchema,
  SlotsResponseSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { Clinic } from '../src/clinics/clinic.schema';
import { addDays, istDate } from '../src/common/time/ist';
import { Doctor } from '../src/doctors/doctor.schema';
import { SEED, seedDemo } from '../src/scripts/demo-seed';
import { ScheduleEntity } from '../src/schedules/schedule.schema';
import { User } from '../src/users/user.schema';
import { createTestApp } from './app';
import { login, nextPhone, slotOutsideCutoff, type Session } from './helpers';

const API = '/api/v1';
const A = `${API}/platform/doctors`;
const PASSWORD = 'Correct1horse';
const code = (body: unknown) => ApiErrorSchema.parse(body).error.code;
let seq = 0;
const nextIp = () => `10.71.0.${(seq += 1)}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

/** The Doqto team's doctors list and detail, and suspending a doctor (AD-01). */
describe('platform doctors (AD-01)', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`${API}/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(set: Record<string, unknown> = {}) {
    const identifier = `pd${(seq += 1)}@example.test`;
    await post('console/auth/register', { name: 'Sam', identifier, password: PASSWORD }).expect(
      201,
    );
    await post('console/auth/verify', { identifier, code: '123456' }).expect(200);
    await db
      .collection('accounts')
      .updateOne({ email: identifier }, { $set: { totpConfirmedAt: new Date(), ...set } });
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    return cookieJar(res);
  }

  let admin: string[];
  let moderator: string[];
  let zoned: string[];
  let patient: Session;
  let doctorId: string;
  let doctorName: string;
  let doctorCity: string;
  let doctorPhone: string;
  let clinicId: string;

  const list = async (query: string, jar = admin) =>
    PlatformDoctorListSchema.parse(
      (await http().get(`${A}${query}`).set('Cookie', jar).expect(200)).body,
    );
  const one = async () =>
    PlatformDoctorSchema.parse(
      (await http().get(`${A}/${doctorId}`).set('Cookie', admin).expect(200)).body,
    );
  const change = (action: 'suspend' | 'restore', body: object, jar = admin) =>
    http().post(`${A}/${doctorId}/${action}`).set('Cookie', jar).send(body);
  const searchIds = async () =>
    (await http().get(`${API}/doctors?limit=50`).expect(200)).body.items.map(
      (d: { id: string }) => d.id,
    ) as string[];
  const slots = (date: string) =>
    http()
      .get(`${API}/doctors/${doctorId}/slots?clinicId=${clinicId}&date=${date}`)
      .set('Authorization', patient.auth);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await seedDemo(
      {
        users: app.get(getModelToken(User.name)),
        doctors: app.get(getModelToken(Doctor.name)),
        clinics: app.get(getModelToken(Clinic.name)),
        schedules: app.get(getModelToken(ScheduleEntity.name)),
      },
      { mode: 'demo' },
    );
    await db.collection('schedules').updateMany(
      {},
      {
        $set: {
          weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
            day,
            start: '00:00',
            end: '23:50',
            slotMinutes: 10,
          })),
        },
      },
    );
    doctorPhone = SEED.doctors[0].phone;
    const user = await db.collection('users').findOne({ phone: doctorPhone });
    const d = await db.collection('doctors').findOne({ userId: user!._id });
    doctorId = d!._id.toHexString();
    doctorName = String(d!.name);
    doctorCity = String(d!.city);
    clinicId = String(d!.clinicIds[0]);
    admin = await account({ platformRole: 'admin' });
    moderator = await account({ platformRoles: ['moderator'] });
    zoned = await account({
      platformRoles: ['verifier'],
      platformScope: { mode: 'scoped', zoneIds: [], shopUnitIds: [] },
    });
    patient = await login(app);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('searches by name, city or the owner phone, filters by status and pages', async () => {
    const all = await list('?limit=50');
    expect(all.total).toBeGreaterThan(1);
    expect(all.items).toHaveLength(all.total);

    const first = await list('?limit=1');
    expect(first.total).toBe(all.total);
    const second = await list(`?limit=1&cursor=${first.nextCursor}`);
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id);

    const ids = async (q: string) => (await list(`?limit=50&q=${encodeURIComponent(q)}`)).items;
    expect((await ids(doctorName)).map((d) => d.id)).toContain(doctorId);
    expect((await ids(doctorCity.toUpperCase())).map((d) => d.id)).toContain(doctorId);
    expect((await ids(doctorPhone.slice(-10))).map((d) => d.id)).toEqual([doctorId]);
    expect(await ids('(.*')).toEqual([]);
    expect((await list('?status=suspended')).total).toBe(0);
    expect((await list('?status=verified&limit=50')).items.every((d) => !d.suspended)).toBe(true);
    await http().get(`${A}?status=gone`).set('Cookie', admin).expect(400);
  });

  it('shows the profile, places and booking counts, and nothing about patients', async () => {
    const detail = await one();
    expect(detail).toMatchObject({ id: doctorId, listed: true, suspension: null });
    expect(detail.ownerPhone).toBe(doctorPhone);
    expect(detail.places[0]).toMatchObject({ id: clinicId, primary: true });
    expect(detail.bookings).toEqual({ total: 0, upcoming: 0, byStatus: [] });
    await http().get(`${A}/${new Types.ObjectId().toHexString()}`).set('Cookie', admin).expect(404);
    await http().get(`${A}/nonsense`).set('Cookie', admin).expect(404);
  });

  it('keeps a limited person with no zones out, and a role without the permission', async () => {
    expect((await list('', zoned)).total).toBe(0);
    await http().get(`${A}/${doctorId}`).set('Cookie', zoned).expect(404);
    await change('suspend', { reason: 'Complaint' }, zoned).expect(404);
    await change('suspend', { reason: 'Complaint' }, moderator).expect(403);
    await http().get(A).expect(401);
  });

  it('shows a zoned person the doctors of their zone city only', async () => {
    const zone = await db
      .collection('zones')
      .insertOne({ name: 'Home', nameKey: 'home', city: doctorCity.toUpperCase(), pincodes: [] });
    const jar = await account({
      platformRoles: ['verifier'],
      platformScope: { mode: 'scoped', zoneIds: [String(zone.insertedId)], shopUnitIds: [] },
    });
    const mine = await list('?limit=50', jar);
    expect(mine.items.map((d) => d.id)).toContain(doctorId);
    expect(mine.items.every((d) => d.city === doctorCity)).toBe(true);
    await http().get(`${A}/${doctorId}`).set('Cookie', jar).expect(200);
  });

  it('suspends with a reason: off search, no new bookings, existing ones kept; restores', async () => {
    const date = addDays(istDate(), 1);
    const free = SlotsResponseSchema.parse((await slots(date).expect(200)).body).slots;
    const first = slotOutsideCutoff(free);
    const book = (slotStart: string) =>
      http().post(`${API}/appointments`).set('Authorization', patient.auth).send({
        doctorId,
        clinicId,
        slotStart,
        patientName: 'Asha',
        patientPhone: patient.user.phone,
      });
    const booked = await book(first.start).expect(201);
    const appointmentId = String(booked.body.appointment.id);

    await change('suspend', { reason: ' ' }).expect(400);
    const out = PlatformDoctorSchema.parse(
      (await change('suspend', { reason: 'Complaint under review' }).expect(200)).body,
    );
    expect(out).toMatchObject({
      listed: false,
      suspended: true,
      suspension: { reason: 'Complaint under review', byName: 'Sam' },
    });
    expect(out.bookings).toMatchObject({ total: 1, upcoming: 1 });
    // A second press changes nothing.
    await change('suspend', { reason: 'Complaint under review' }).expect(200);
    expect((await list('?status=suspended')).items.map((d) => d.id)).toEqual([doctorId]);
    expect((await list('?status=verified&limit=50')).items.map((d) => d.id)).not.toContain(
      doctorId,
    );

    expect(await searchIds()).not.toContain(doctorId);
    await slots(date).expect(404);
    await book(free.at(-1)!.start).expect(404);
    const moved = await http()
      .post(`${API}/appointments/${appointmentId}/reschedule`)
      .set('Authorization', patient.auth)
      .send({ slotStart: free.at(-1)!.start })
      .expect(409);
    expect(code(moved.body)).toBe('CONFLICT');
    const kept = await db
      .collection('appointments')
      .findOne({ _id: new Types.ObjectId(appointmentId) });
    expect(kept!.status).toBe('pending_payment');

    // The doctor's own edits cannot list them again.
    const doctor = await login(app, doctorPhone);
    await http()
      .patch(`${API}/doctor/profile`)
      .set('Authorization', doctor.auth)
      .send({ bio: 'Back again' })
      .expect(200);
    expect(await searchIds()).not.toContain(doctorId);
    const walkIn = await http()
      .post(`${API}/clinic/appointments`)
      .set('Authorization', doctor.auth)
      .send({
        doctorId,
        clinicId,
        patientName: 'Ravi',
        patientPhone: nextPhone(),
        source: 'walk_in',
      })
      .expect(409);
    expect(code(walkIn.body)).toBe('CONFLICT');

    await change('restore', {}).expect(400);
    const back = PlatformDoctorSchema.parse(
      (await change('restore', { reason: 'Cleared' }).expect(200)).body,
    );
    expect(back).toMatchObject({ listed: true, suspended: false, suspension: null });
    expect(await searchIds()).toContain(doctorId);
    await change('restore', { reason: 'Cleared' }).expect(200);

    const audit = await db
      .collection('auditLogs')
      .find({ entity: 'doctors', action: /^doctor\.(suspend|restore)$/ })
      .sort({ _id: 1 })
      .toArray();
    expect(audit.map((a) => [a.action, a.after.reason])).toEqual([
      ['doctor.suspend', 'Complaint under review'],
      ['doctor.restore', 'Cleared'],
    ]);
  });
});
