import {
  ApiErrorSchema,
  FacilityPageSchema,
  PlatformClinicListSchema,
  PlatformClinicSchema,
  SlotsResponseSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { Clinic } from '../src/clinics/clinic.schema';
import { addDays, istDate } from '../src/common/time/ist';
import { AffiliationSyncService } from '../src/console-auth/affiliation-sync.service';
import { Unit } from '../src/console-auth/organization.schema';
import { UnitPublishingService } from '../src/console-auth/unit-publishing.service';
import { Doctor } from '../src/doctors/doctor.schema';
import { SEED, seedDemo } from '../src/scripts/demo-seed';
import { ScheduleEntity } from '../src/schedules/schedule.schema';
import { User } from '../src/users/user.schema';
import { createTestApp } from './app';
import { login, nextPhone, slotOutsideCutoff, type Session } from './helpers';

const API = '/api/v1';
const A = `${API}/platform/clinics`;
const PASSWORD = 'Correct1horse';
const OWNER_PHONE = '+919812345678';
const code = (body: unknown) => ApiErrorSchema.parse(body).error.code;
let seq = 0;
const nextIp = () => `10.72.0.${(seq += 1)}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

const profile = {
  facilityName: 'Zenith Care Hospital',
  facilityType: 'hospital',
  registrationNumber: 'CEA-KA-2012-0456',
  registrationAuthority: 'Karnataka Health Department',
  address: '12 Main Road',
  area: 'Vidyanagar',
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580021',
  phone: '+91 98765 43210',
  about: 'A 50-bed hospital.',
};

/** The Doqto team's hospitals and clinics list and detail, and suspending one (AD-02). */
describe('platform clinics (AD-02)', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`${API}/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(set: Record<string, unknown> = {}) {
    const identifier = `pc${(seq += 1)}@example.test`;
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
  let doctorPhone: string;
  const unitId = new Types.ObjectId();
  const pendingUnitId = new Types.ObjectId();
  const placeId = new Types.ObjectId();
  const ownerId = new Types.ObjectId();
  const slug = 'zenith-care-hospital-hubballi';

  const list = async (query: string, jar = admin) =>
    PlatformClinicListSchema.parse(
      (await http().get(`${A}${query}`).set('Cookie', jar).expect(200)).body,
    );
  const one = async (id = unitId) =>
    PlatformClinicSchema.parse(
      (await http().get(`${A}/${String(id)}`).set('Cookie', admin).expect(200)).body,
    );
  const change = (action: 'suspend' | 'restore', body: object, jar = admin, id = unitId) =>
    http().post(`${A}/${String(id)}/${action}`).set('Cookie', jar).send(body);
  const publicSlugs = async () =>
    FacilityPageSchema.parse((await http().get(`${API}/facilities`).expect(200)).body).items.map(
      (f) => f.slug,
    );
  const doctorPlaces = async () => {
    const d = await db.collection('doctors').findOne({ _id: new Types.ObjectId(doctorId) });
    return (d!.clinicIds as Types.ObjectId[]).map(String);
  };
  const slots = (date: string) =>
    http()
      .get(`${API}/doctors/${doctorId}/slots?clinicId=${String(placeId)}&date=${date}`)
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
    doctorPhone = SEED.doctors[0].phone;
    const user = await db.collection('users').findOne({ phone: doctorPhone });
    const d = await db.collection('doctors').findOne({ userId: user!._id });
    doctorId = d!._id.toHexString();
    doctorName = String(d!.name);
    const ownPlace = (d!.clinicIds as Types.ObjectId[])[0]!;

    // An approved Hospital / Clinic with its place, and a doctor linked to it.
    const doctorUnitId = new Types.ObjectId();
    const orgId = new Types.ObjectId();
    const otherOrg = new Types.ObjectId();
    const now = { createdAt: new Date(), updatedAt: new Date() };
    await db.collection('accounts').insertOne({
      _id: ownerId,
      name: 'Meera Owner',
      phone: OWNER_PHONE,
      status: 'active',
      ...now,
    });
    await db.collection('organizations').insertMany([
      { _id: orgId, name: 'Zenith', ownerAccountId: ownerId, ...now },
      { _id: otherOrg, name: 'New', ownerAccountId: new Types.ObjectId(), ...now },
    ]);
    await db.collection('units').insertMany([
      {
        _id: unitId,
        organizationId: orgId,
        kind: 'facility',
        name: profile.facilityName,
        status: 'verified',
        profile,
        reviewedAt: new Date(),
        ...now,
      },
      {
        _id: pendingUnitId,
        organizationId: otherOrg,
        kind: 'facility',
        name: 'Waiting Clinic',
        status: 'pending',
        profile: { ...profile, facilityName: 'Waiting Clinic', city: 'Delhi', pincode: '110001' },
        ...now,
      },
    ]);
    await db.collection('clinics').insertOne({
      _id: placeId,
      unitId,
      ownerAccountId: ownerId,
      name: profile.facilityName,
      address: { line1: '12 Main Road', city: 'Hubballi', state: 'Karnataka', pincode: '580021' },
      photos: [],
      doctorIds: [],
      staffUserIds: [],
      timezone: 'Asia/Kolkata',
      ...now,
    });
    await db.collection('facilities').insertOne({
      unitId,
      slug,
      name: profile.facilityName,
      type: 'hospital',
      city: 'hubballi',
      cityLabel: 'Hubballi',
      state: 'Karnataka',
      addressLine: '12 Main Road',
      pincode: '580021',
      placeIds: [placeId],
      isListed: true,
      ...now,
    });
    await db.collection('doctors').updateOne({ _id: d!._id }, { $set: { unitId: doctorUnitId } });
    await db.collection('clinics').updateOne({ _id: ownPlace }, { $set: { unitId: doctorUnitId } });
    await db.collection('affiliations').insertOne({
      doctorId: d!._id,
      doctorUnitId,
      placeId,
      facilityUnitId: unitId,
      status: 'active',
      open: true,
      initiatedBy: 'facility',
      initiatedByAccountId: ownerId,
      title: 'Consultant',
      frontDesk: 'none',
      ...now,
    });
    await app.get(AffiliationSyncService).syncDoctor(d!._id);
    const own = await db.collection('schedules').findOne({ doctorId: d!._id });
    const { _id: _drop, ...schedule } = own!;
    await db.collection('schedules').insertOne({
      ...schedule,
      clinicId: placeId,
      weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day,
        start: '00:00',
        end: '23:50',
        slotMinutes: 10,
      })),
    });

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
    expect(all.total).toBe(2);
    expect(all.items.map((c) => c.name)).toEqual(['Waiting Clinic', 'Zenith Care Hospital']);
    const first = await list('?limit=1');
    const second = await list(`?limit=1&cursor=${first.nextCursor}`);
    expect(second.items[0]!.id).toBe(String(unitId));
    expect(second.nextCursor).toBeNull();

    const ids = async (q: string) =>
      (await list(`?q=${encodeURIComponent(q)}`)).items.map((c) => c.id);
    expect(await ids('zenith')).toEqual([String(unitId)]);
    expect(await ids('HUBBALLI')).toEqual([String(unitId)]);
    expect(await ids('98123 45678')).toEqual([String(unitId)]);
    expect(await ids('(.*')).toEqual([]);
    expect((await list('?status=pending')).items.map((c) => c.id)).toEqual([String(pendingUnitId)]);
    expect((await list('?status=verified')).items.map((c) => c.id)).toEqual([String(unitId)]);
    expect((await list('?status=suspended')).total).toBe(0);
    await http().get(`${A}?status=gone`).set('Cookie', admin).expect(400);
  });

  it('shows the profile, places, linked doctors and booking counts', async () => {
    const detail = await one();
    expect(detail).toMatchObject({
      name: 'Zenith Care Hospital',
      type: 'hospital',
      slug,
      ownerName: 'Meera Owner',
      ownerPhone: OWNER_PHONE,
      listed: true,
      suspension: null,
      bookings: { total: 0, upcoming: 0, byStatus: [] },
    });
    expect(detail.places).toMatchObject([{ id: String(placeId), pincode: '580021' }]);
    expect(detail.doctors).toEqual([
      { id: doctorId, name: doctorName, title: 'Consultant', listed: true },
    ]);
    expect(await one(pendingUnitId)).toMatchObject({
      name: 'Waiting Clinic',
      slug: null,
      listed: false,
      verificationStatus: 'pending',
      places: [],
      doctors: [],
    });
    await http().get(`${A}/${new Types.ObjectId().toHexString()}`).set('Cookie', admin).expect(404);
    await http().get(`${A}/nonsense`).set('Cookie', admin).expect(404);
    // Nothing to take off the site before approval.
    await change('suspend', { reason: 'Complaint' }, admin, pendingUnitId).expect(409);
  });

  it('keeps zones and roles apart', async () => {
    expect((await list('', zoned)).total).toBe(0);
    await http().get(`${A}/${String(unitId)}`).set('Cookie', zoned).expect(404);
    await change('suspend', { reason: 'Complaint' }, zoned).expect(404);
    await change('suspend', { reason: 'Complaint' }, moderator).expect(403);
    await http().get(A).expect(401);
    const zone = await db
      .collection('zones')
      .insertOne({ name: 'Home', nameKey: 'home', city: 'HUBBALLI', pincodes: [] });
    const jar = await account({
      platformRoles: ['verifier'],
      platformScope: { mode: 'scoped', zoneIds: [String(zone.insertedId)], shopUnitIds: [] },
    });
    expect((await list('', jar)).items.map((c) => c.id)).toEqual([String(unitId)]);
    await http().get(`${A}/${String(pendingUnitId)}`).set('Cookie', jar).expect(404);
  });

  it('suspends: off the public pages, no new bookings there, existing kept; restores', async () => {
    const date = addDays(istDate(), 1);
    const free = SlotsResponseSchema.parse((await slots(date).expect(200)).body).slots;
    const first = slotOutsideCutoff(free);
    const book = (slotStart: string) =>
      http()
        .post(`${API}/appointments`)
        .set('Authorization', patient.auth)
        .send({
          doctorId,
          clinicId: String(placeId),
          slotStart,
          patientName: 'Asha',
          patientPhone: patient.user.phone,
        });
    const booked = await book(first.start).expect(201);
    const appointmentId = String(booked.body.appointment.id);
    expect(await publicSlugs()).toContain(slug);

    await change('suspend', { reason: ' ' }).expect(400);
    const out = PlatformClinicSchema.parse(
      (await change('suspend', { reason: 'Complaint under review' }).expect(200)).body,
    );
    expect(out).toMatchObject({
      listed: false,
      suspended: true,
      suspension: { reason: 'Complaint under review', byName: 'Sam' },
      bookings: { total: 1, upcoming: 1 },
    });
    await change('suspend', { reason: 'Complaint under review' }).expect(200);
    expect((await list('?status=suspended')).items.map((c) => c.id)).toEqual([String(unitId)]);
    expect((await list('?status=verified')).total).toBe(0);

    expect(await publicSlugs()).not.toContain(slug);
    await http().get(`${API}/facilities/${slug}`).expect(404);
    expect(await doctorPlaces()).not.toContain(String(placeId));
    await slots(date).expect(404);
    await book(free.at(-1)!.start).expect(404);
    const moved = await http()
      .post(`${API}/appointments/${appointmentId}/reschedule`)
      .set('Authorization', patient.auth)
      .send({ slotStart: free.at(-1)!.start })
      .expect(409);
    expect(code(moved.body)).toBe('CONFLICT');
    const doctor = await login(app, doctorPhone);
    const walkIn = await http()
      .post(`${API}/clinic/appointments`)
      .set('Authorization', doctor.auth)
      .send({
        doctorId,
        clinicId: String(placeId),
        patientName: 'Ravi',
        patientPhone: nextPhone(),
        source: 'walk_in',
      })
      .expect(409);
    expect(code(walkIn.body)).toBe('CONFLICT');
    const kept = await db
      .collection('appointments')
      .findOne({ _id: new Types.ObjectId(appointmentId) });
    expect(kept!.status).toBe('pending_payment');

    // An approved profile edit publishes the unit again: it must stay off the site.
    const unit = await app.get(getModelToken(Unit.name)).findById(unitId);
    await app.get(UnitPublishingService).sync(unit, ownerId);
    expect(await publicSlugs()).not.toContain(slug);
    expect(await doctorPlaces()).not.toContain(String(placeId));

    await change('restore', {}).expect(400);
    const back = PlatformClinicSchema.parse(
      (await change('restore', { reason: 'Cleared' }).expect(200)).body,
    );
    expect(back).toMatchObject({ listed: true, suspended: false, suspension: null });
    expect(await publicSlugs()).toContain(slug);
    expect(await doctorPlaces()).toContain(String(placeId));
    await change('restore', { reason: 'Cleared' }).expect(200);

    const audit = await db
      .collection('auditLogs')
      .find({ entity: 'facilities', action: /^clinic\.(suspend|restore)$/ })
      .sort({ _id: 1 })
      .toArray();
    expect(audit.map((a) => [a.action, a.after.reason])).toEqual([
      ['clinic.suspend', 'Complaint under review'],
      ['clinic.restore', 'Cleared'],
    ]);
  });
});
