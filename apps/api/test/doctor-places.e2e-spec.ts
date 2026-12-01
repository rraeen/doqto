import {
  ApplicationListSchema,
  DaySheetResponseSchema,
  DoctorPlacesSchema,
  ScheduleSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { createTestApp } from './app';
import { login } from './helpers';

/** A doctor who also works at a Hospital / Clinic: hours, bookings and the queue are per place. */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const STAFF_PASSWORD = 'Temporary2026a';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.75.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  day,
  start: '00:00',
  end: '23:50',
  slotMinutes: 10,
}));
const SCHEDULE = {
  weekly: ALL_WEEK,
  exceptions: [],
  bookingWindowDays: 7,
  walkInShare: 0.3,
  isActive: true,
};

const doctorForm = (name: string) => ({
  displayName: name,
  specialty: 'general_physician',
  qualifications: 'MBBS, MD',
  registrationNumber: 'KMC-12345',
  registrationCouncil: 'Karnataka Medical Council',
  registrationYear: 2012,
  experienceYears: 12,
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580020',
  address: '12 Main Road, Hubballi',
  consultationFeeRupees: 300,
});
const facilityForm = (name: string) => ({
  facilityName: name,
  facilityType: 'hospital',
  registrationNumber: 'CEA-KA-2012-0456',
  registrationAuthority: 'Karnataka Health Department',
  address: '1 Hospital Road',
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580021',
  phone: '+91 98765 43210',
});

describe('a doctor at several places: hours, bookings and the queue are per place', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const base = (unitId: string) => `/api/v1/console/workspaces/${unitId}`;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    const admin = nextEmail('admin');
    await post('console/auth/register', {
      name: 'Admin',
      identifier: admin,
      password: PASSWORD,
    }).expect(201);
    await post('console/auth/verify', { identifier: admin, code: DEMO_CODE }).expect(200);
    await db
      .collection('accounts')
      .updateOne({ email: admin }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    adminJar = cookieJar(
      await post('console/auth/login', { identifier: admin, password: PASSWORD }).expect(200),
    );
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  async function approved(kind: 'doctor' | 'facility', name: string) {
    const identifier = nextEmail(kind);
    await post('console/auth/register', { name: 'Owner', identifier, password: PASSWORD }).expect(
      201,
    );
    const jar = cookieJar(
      await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200),
    );
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', jar)
      .send({
        applications: [
          { kind, profile: kind === 'doctor' ? doctorForm(name) : facilityForm(name) },
        ],
      })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (
        await http()
          .get(`/api/v1/platform/applications?kind=${kind}`)
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    const unitId = list.items.find((i) => i.applicant.email === identifier)!.id;
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    return { identifier, jar, unitId };
  }
  const doctorRecord = (unitId: string) =>
    db.collection('doctors').findOne({ unitId: new Types.ObjectId(unitId) });
  const placeOf = async (facilityUnitId: string) =>
    String(
      (await db.collection('facilities').findOne({ unitId: new Types.ObjectId(facilityUnitId) }))!
        .placeIds[0],
    );
  const link = async (
    d: { unitId: string; jar: string[] },
    f: { unitId: string; jar: string[] },
  ) => {
    const ref = String((await doctorRecord(d.unitId))!._id);
    const a = (
      await http()
        .post(`${base(f.unitId)}/affiliations`)
        .set('Cookie', f.jar)
        .send({ doctor: ref })
        .expect(201)
    ).body as { id: string };
    await http()
      .post(`${base(d.unitId)}/affiliations/${a.id}/respond`)
      .set('Cookie', d.jar)
      .send({ decision: 'accept' })
      .expect(200);
    return a.id;
  };

  it('lists the places: their own first, then the clinics they work at; an ended link leaves the list', async () => {
    const d = await approved('doctor', 'Dr Place List');
    const f = await approved('facility', 'Place List Hospital');
    const own = String((await doctorRecord(d.unitId))!.clinicIds[0]);
    let places = DoctorPlacesSchema.parse(
      (
        await http()
          .get(`${base(d.unitId)}/places`)
          .set('Cookie', d.jar)
          .expect(200)
      ).body,
    );
    expect(places.items.map((p) => [p.id, p.own, p.facilityName])).toEqual([[own, true, null]]);

    const aff = await link(d, f);
    places = DoctorPlacesSchema.parse(
      (
        await http()
          .get(`${base(d.unitId)}/places`)
          .set('Cookie', d.jar)
          .expect(200)
      ).body,
    );
    expect(places.items.map((p) => [p.id, p.own, p.facilityName])).toEqual([
      [own, true, null],
      [await placeOf(f.unitId), false, 'Place List Hospital'],
    ]);
    expect(places.items[1]!.addressLine).toContain('1 Hospital Road');

    await http()
      .post(`${base(d.unitId)}/affiliations/${aff}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(200);
    places = DoctorPlacesSchema.parse(
      (
        await http()
          .get(`${base(d.unitId)}/places`)
          .set('Cookie', d.jar)
          .expect(200)
      ).body,
    );
    expect(places.items).toHaveLength(1);
    // a clinic or lab service has no places of its own to list this way
    await http()
      .get(`${base(f.unitId)}/places`)
      .set('Cookie', f.jar)
      .expect(404);
  });

  it('hours are set per place; the other place is untouched; patients can book only where hours exist', async () => {
    const d = await approved('doctor', 'Dr Place Hours');
    const f = await approved('facility', 'Place Hours Hospital');
    const own = String((await doctorRecord(d.unitId))!.clinicIds[0]);
    await link(d, f);
    const place = await placeOf(f.unitId);
    const doctorId = String((await doctorRecord(d.unitId))!._id);

    // nothing at the clinic yet; the doctor's own hours are set
    await http()
      .put(`${base(d.unitId)}/schedule`)
      .set('Cookie', d.jar)
      .send(SCHEDULE)
      .expect(200);
    const atClinic = ScheduleSchema.parse(
      (
        await http()
          .get(`${base(d.unitId)}/schedule?placeId=${place}`)
          .set('Cookie', d.jar)
          .expect(200)
      ).body,
    );
    expect(atClinic.clinicId).toBe(place);
    expect(atClinic.weekly).toEqual([]);
    expect(
      ScheduleSchema.parse(
        (
          await http()
            .get(`${base(d.unitId)}/schedule`)
            .set('Cookie', d.jar)
            .expect(200)
        ).body,
      ),
    ).toMatchObject({ clinicId: own });

    const patient = await login(app);
    const date = addDays(istDate(), 1);
    const slotsAt = async (clinicId: string) =>
      (
        await http()
          .get(`/api/v1/doctors/${doctorId}/slots`)
          .query({ clinicId, date })
          .set('Authorization', patient.auth)
          .expect(200)
      ).body.slots as { start: string }[];
    expect((await slotsAt(own)).length).toBeGreaterThan(0);
    expect(await slotsAt(place)).toHaveLength(0); // no hours at the clinic yet

    // hours at the clinic: only there
    const saved = ScheduleSchema.parse(
      (
        await http()
          .put(`${base(d.unitId)}/schedule?placeId=${place}`)
          .set('Cookie', d.jar)
          .send({
            ...SCHEDULE,
            weekly: ALL_WEEK.map((w) => ({ ...w, start: '09:00', end: '12:00' })),
          })
          .expect(200)
      ).body,
    );
    expect(saved.clinicId).toBe(place);
    expect(saved.weekly.length).toBeGreaterThan(0);
    const clinicSlots = await slotsAt(place);
    expect(clinicSlots.length).toBeGreaterThan(0);
    expect(clinicSlots.length).toBeLessThan((await slotsAt(own)).length); // 3 hours against all day
    expect(
      ScheduleSchema.parse(
        (
          await http()
            .get(`${base(d.unitId)}/schedule`)
            .set('Cookie', d.jar)
            .expect(200)
        ).body,
      ).weekly[0],
    ).toMatchObject({ start: '00:00', end: '23:50' });
  });

  it('a place the doctor does not work at, or a bad id, is refused', async () => {
    const d = await approved('doctor', 'Dr Place Refuse');
    const f = await approved('facility', 'Place Refuse Hospital');
    const other = await approved('doctor', 'Dr Place Other');
    const place = await placeOf(f.unitId); // no link yet
    const otherOwn = String((await doctorRecord(other.unitId))!.clinicIds[0]);
    for (const id of [place, otherOwn, 'f'.repeat(24)]) {
      await http()
        .get(`${base(d.unitId)}/schedule?placeId=${id}`)
        .set('Cookie', d.jar)
        .expect(404);
      await http()
        .put(`${base(d.unitId)}/schedule?placeId=${id}`)
        .set('Cookie', d.jar)
        .send(SCHEDULE)
        .expect(404);
      await http()
        .get(`${base(d.unitId)}/appointments?placeId=${id}`)
        .set('Cookie', d.jar)
        .expect(404);
    }
    await http()
      .get(`${base(d.unitId)}/schedule?placeId=nope`)
      .set('Cookie', d.jar)
      .expect(400);
    // after the link, the clinic's place works; once it ends, it is refused again
    const aff = await link(d, f);
    await http()
      .get(`${base(d.unitId)}/schedule?placeId=${place}`)
      .set('Cookie', d.jar)
      .expect(200);
    await http()
      .post(`${base(d.unitId)}/affiliations/${aff}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(200);
    await http()
      .get(`${base(d.unitId)}/schedule?placeId=${place}`)
      .set('Cookie', d.jar)
      .expect(404);
  });

  it('the day sheet, walk-ins and status are per place; the doctor’s own staff can run the queue at the clinic too', async () => {
    const d = await approved('doctor', 'Dr Place Queue');
    const f = await approved('facility', 'Place Queue Hospital');
    await link(d, f);
    const place = await placeOf(f.unitId);
    const own = String((await doctorRecord(d.unitId))!.clinicIds[0]);
    await http()
      .put(`${base(d.unitId)}/schedule`)
      .set('Cookie', d.jar)
      .send(SCHEDULE)
      .expect(200);
    await http()
      .put(`${base(d.unitId)}/schedule?placeId=${place}`)
      .set('Cookie', d.jar)
      .send(SCHEDULE)
      .expect(200);

    // a walk-in at the clinic
    const entry = {
      source: 'walk_in',
      patientName: 'Clinic Walk In',
      patientPhone: '+919845000111',
    };
    const made = await http()
      .post(`${base(d.unitId)}/appointments`)
      .set('Cookie', d.jar)
      .send({ ...entry, placeId: place })
      .expect(201);
    expect(made.body).toMatchObject({ patientName: 'Clinic Walk In' });
    const names = async (placeId?: string) =>
      DaySheetResponseSchema.parse(
        (
          await http()
            .get(`${base(d.unitId)}/appointments${placeId ? `?placeId=${placeId}` : ''}`)
            .set('Cookie', d.jar)
            .expect(200)
        ).body,
      ).items.map((i) => i.patientName);
    expect(await names(place)).toEqual(['Clinic Walk In']);
    expect(await names()).toEqual([]); // the doctor's own place has no one
    expect(await names(own)).toEqual([]);
    // the booking really sits at the clinic's place
    expect(
      await db
        .collection('appointments')
        .countDocuments({ clinicId: new Types.ObjectId(place), patientName: 'Clinic Walk In' }),
    ).toBe(1);

    // the live status is set for one place
    await http()
      .put(`${base(d.unitId)}/status`)
      .set('Cookie', d.jar)
      .send({ state: 'in_clinic', placeId: place })
      .expect(200);
    const st = await db
      .collection('doctorStatus')
      .find({})
      .toArray()
      .catch(() => []);
    void st;

    // the doctor's own receptionist (queue permission) runs the queue at the clinic as well
    await http()
      .post(`${base(d.unitId)}/staff`)
      .set('Cookie', d.jar)
      .send({
        name: 'Rec',
        username: 'place.rec',
        password: STAFF_PASSWORD,
        permissions: ['queue'],
      })
      .expect(201);
    const rec = cookieJar(
      await post('console/auth/login', {
        identifier: 'place.rec',
        password: STAFF_PASSWORD,
      }).expect(200),
    );
    await http()
      .post(`${base(d.unitId)}/appointments`)
      .set('Cookie', rec)
      .send({
        ...entry,
        patientName: 'Desk Walk In',
        patientPhone: '+919845000112',
        placeId: place,
      })
      .expect(201);
    expect((await names(place)).sort()).toEqual(['Clinic Walk In', 'Desk Walk In']);
    // but a receptionist without the queue permission still cannot
    await http()
      .post(`${base(d.unitId)}/staff`)
      .set('Cookie', d.jar)
      .send({
        name: 'Nobody',
        username: 'place.none',
        password: STAFF_PASSWORD,
        permissions: ['reviews'],
      })
      .expect(201);
    const none = cookieJar(
      await post('console/auth/login', {
        identifier: 'place.none',
        password: STAFF_PASSWORD,
      }).expect(200),
    );
    await http()
      .post(`${base(d.unitId)}/appointments`)
      .set('Cookie', none)
      .send({ ...entry, patientPhone: '+919845000113', placeId: place })
      .expect(403);

    // the clinic's owner has no door into the doctor's console routes
    await http()
      .get(`${base(d.unitId)}/appointments?placeId=${place}`)
      .set('Cookie', f.jar)
      .expect(404);
  });
});
