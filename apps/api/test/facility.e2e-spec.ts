import {
  ApiErrorSchema,
  ApplicationListSchema,
  MyProfileSchema,
  PERMISSIONS_BY_KIND,
  ProfileChangeDetailSchema,
  ProfileChangeListSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { JPEG } from '../src/integrations/storage/test-files';
import { createTestApp } from './app';

/** A Hospital / Clinic: apply, be approved and listed, edit with approval, and have staff. */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const STAFF_PASSWORD = 'Temporary2026a';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.73.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const errorCode = (body: unknown) => ApiErrorSchema.parse(body).error.code;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

const facilityForm = {
  facilityName: 'City Care Hospital',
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

describe('Hospital / Clinic: apply, approval, listing and profile edits', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const profileUrl = (unitId: string) => `/api/v1/console/workspaces/${unitId}/profile`;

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

  async function owner() {
    const identifier = nextEmail('facowner');
    await post('console/auth/register', { name: 'Owner', identifier, password: PASSWORD }).expect(
      201,
    );
    const jar = cookieJar(
      await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200),
    );
    return { identifier, jar };
  }
  /** An owner whose facility application waits for review. */
  async function applied(form: object = facilityForm) {
    const o = await owner();
    const res = await http()
      .post('/api/v1/console/applications')
      .set('Cookie', o.jar)
      .send({ applications: [{ kind: 'facility', profile: form }] })
      .expect(201);
    expect((res.body as { kind: string }[]).map((w) => w.kind)).toEqual(['facility']);
    const list = ApplicationListSchema.parse(
      (
        await http()
          .get('/api/v1/platform/applications?kind=facility')
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    const unitId = list.items.find((i) => i.applicant.email === o.identifier)!.id;
    return { ...o, unitId };
  }
  const decide = (unitId: string, body: object) =>
    http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send(body);
  const listing = (unitId: string) =>
    db.collection('facilities').findOne({ unitId: new Types.ObjectId(unitId) });
  const place = (unitId: string) =>
    db.collection('clinics').findOne({ unitId: new Types.ObjectId(unitId) });

  it('an application is checked: type, registration, PIN code and phone', async () => {
    const o = await owner();
    for (const bad of [
      { facilityType: 'spa' },
      { pincode: '1234' },
      { phone: 'call' },
      { registrationNumber: '' },
    ]) {
      const res = await http()
        .post('/api/v1/console/applications')
        .set('Cookie', o.jar)
        .send({ applications: [{ kind: 'facility', profile: { ...facilityForm, ...bad } }] });
      expect(res.status).toBe(400);
    }
    // another service's field is refused
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', o.jar)
      .send({
        applications: [{ kind: 'facility', profile: { ...facilityForm, displayName: 'x' } }],
      })
      .expect(400);
  });

  it('approving lists the Hospital / Clinic and creates its place; sending back unlists it; approving again keeps the address', async () => {
    const a = await applied();
    expect(await listing(a.unitId)).toBeNull(); // nothing is public while it is pending

    await decide(a.unitId, { decision: 'approve' }).expect(200);
    const l = (await listing(a.unitId))!;
    expect(l).toMatchObject({
      name: 'City Care Hospital',
      type: 'hospital',
      city: 'hubballi',
      cityLabel: 'Hubballi',
      state: 'Karnataka',
      area: 'Vidyanagar',
      addressLine: '12 Main Road',
      pincode: '580021',
      phone: '+91 98765 43210',
      isListed: true,
      about: 'A 50-bed hospital.',
    });
    expect(l.slug).toMatch(/^city-care-hospital-hubballi/);
    const p = (await place(a.unitId))!;
    expect(p).toMatchObject({ name: 'City Care Hospital', phone: '+91 98765 43210' });
    expect(p.address).toMatchObject({
      line1: '12 Main Road',
      area: 'Vidyanagar',
      city: 'Hubballi',
      state: 'Karnataka',
      pincode: '580021',
    });
    expect(l.placeIds.map(String)).toEqual([String(p._id)]);

    await decide(a.unitId, { decision: 'request_changes', note: 'Please add the licence' }).expect(
      200,
    );
    expect((await listing(a.unitId))!.isListed).toBe(false);

    // The owner resubmits the application, then the team approves it again.
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', a.jar)
      .send({ applications: [{ kind: 'facility', profile: facilityForm }] })
      .expect(201);
    await decide(a.unitId, { decision: 'approve' }).expect(200);
    const again = (await listing(a.unitId))!;
    expect(again.isListed).toBe(true);
    expect(again.slug).toBe(l.slug); // the address of a listing never changes under patients
    expect(String((await place(a.unitId))!._id)).toBe(String(p._id)); // the same place, not a new one
  });

  it('two Hospitals / Clinics with the same name in one city get different pages', async () => {
    const a = await applied({ ...facilityForm, facilityName: 'Twin Clinic' });
    const b = await applied({
      ...facilityForm,
      facilityName: 'Twin Clinic',
      registrationNumber: 'CEA-2',
    });
    await decide(a.unitId, { decision: 'approve' }).expect(200);
    await decide(b.unitId, { decision: 'approve' }).expect(200);
    const slugs = [(await listing(a.unitId))!.slug, (await listing(b.unitId))!.slug];
    expect(new Set(slugs).size).toBe(2);
  });

  it('edits wait for approval; the listing and the place change only when the team approves', async () => {
    const a = await applied({ ...facilityForm, facilityName: 'Edit Test Clinic' });
    await http().get(profileUrl(a.unitId)).set('Cookie', a.jar).expect(403); // not approved yet
    await decide(a.unitId, { decision: 'approve' }).expect(200);

    const mine = MyProfileSchema.parse(
      (await http().get(profileUrl(a.unitId)).set('Cookie', a.jar).expect(200)).body,
    );
    expect(mine).toMatchObject({ pending: null, listed: true, current: { photoUrl: null } });
    // nothing changed: refused
    await http()
      .put(profileUrl(a.unitId))
      .set('Cookie', a.jar)
      .send({ profile: { ...facilityForm, facilityName: 'Edit Test Clinic' } })
      .expect(400);
    // a doctor's field in a facility form: refused
    await http()
      .put(profileUrl(a.unitId))
      .set('Cookie', a.jar)
      .send({ profile: { ...facilityForm, displayName: 'x' } })
      .expect(400);

    const edited = {
      ...facilityForm,
      facilityName: 'Edit Test Clinic Plus',
      phone: '0836 2345678',
      area: 'Keshwapur',
    };
    const saved = MyProfileSchema.parse(
      (
        await http()
          .put(profileUrl(a.unitId))
          .set('Cookie', a.jar)
          .send({ profile: edited })
          .expect(200)
      ).body,
    );
    expect(saved.pending?.changedFields.sort()).toEqual(['area', 'facilityName', 'phone']);
    expect((await listing(a.unitId))!.name).toBe('Edit Test Clinic'); // patients still see the approved one

    await http()
      .put(`${profileUrl(a.unitId)}/photo`)
      .set('Cookie', a.jar)
      .attach('file', JPEG, { filename: 'front.jpg', contentType: 'image/jpeg' })
      .expect(200);

    const queue = ProfileChangeListSchema.parse(
      (await http().get('/api/v1/platform/profile-changes').set('Cookie', adminJar).expect(200))
        .body,
    );
    const item = queue.items.find((i) => i.id === a.unitId)!;
    expect(item).toMatchObject({ kind: 'facility', name: 'Edit Test Clinic', photoChanged: true });
    const detail = ProfileChangeDetailSchema.parse(
      (
        await http()
          .get(`/api/v1/platform/profile-changes/${a.unitId}`)
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    expect(detail.proposed.profile.facilityName).toBe('Edit Test Clinic Plus');
    expect(detail.current.profile.facilityName).toBe('Edit Test Clinic');

    await http()
      .post(`/api/v1/platform/profile-changes/${a.unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    const l = (await listing(a.unitId))!;
    expect(l).toMatchObject({
      name: 'Edit Test Clinic Plus',
      phone: '0836 2345678',
      area: 'Keshwapur',
    });
    expect(l.photoUrl).toEqual(expect.any(String));
    expect(
      await db.collection('units').findOne({ _id: new Types.ObjectId(a.unitId) }),
    ).toMatchObject({ name: 'Edit Test Clinic Plus' });
    expect(await place(a.unitId)).toMatchObject({
      name: 'Edit Test Clinic Plus',
      phone: '0836 2345678',
    });
    expect(l.slug).toMatch(/^edit-test-clinic-hubballi/); // the page address stays
  });

  it('a rejected edit keeps the old listing and tells the owner why', async () => {
    const a = await applied({ ...facilityForm, facilityName: 'Reject Test Clinic' });
    await decide(a.unitId, { decision: 'approve' }).expect(200);
    await http()
      .put(profileUrl(a.unitId))
      .set('Cookie', a.jar)
      .send({ profile: { ...facilityForm, facilityName: 'Reject Test Clinic Edited' } })
      .expect(200);
    const url = `/api/v1/platform/profile-changes/${a.unitId}/decision`;
    await http()
      .post(url)
      .set('Cookie', adminJar)
      .send({ decision: 'reject', note: 'no' })
      .expect(400);
    await http()
      .post(url)
      .set('Cookie', adminJar)
      .send({ decision: 'reject', note: 'Use the registered name' })
      .expect(200);
    expect((await listing(a.unitId))!.name).toBe('Reject Test Clinic');
    const mine = MyProfileSchema.parse(
      (await http().get(profileUrl(a.unitId)).set('Cookie', a.jar).expect(200)).body,
    );
    expect(mine.pending).toMatchObject({
      status: 'rejected',
      reviewNote: 'Use the registered name',
    });
  });

  it('a suspended Hospital / Clinic cannot edit, and a doctor service has no facility screens', async () => {
    const a = await applied({ ...facilityForm, facilityName: 'Suspend Test Clinic' });
    await decide(a.unitId, { decision: 'approve' }).expect(200);
    await db
      .collection('units')
      .updateOne({ _id: new Types.ObjectId(a.unitId) }, { $set: { status: 'suspended' } });
    expect(
      errorCode(
        (
          await http()
            .put(profileUrl(a.unitId))
            .set('Cookie', a.jar)
            .send({ profile: { ...facilityForm, facilityName: 'Suspend Test Clinic X' } })
            .expect(403)
        ).body,
      ),
    ).toBe('FORBIDDEN');
    // the schedule, queue and chat belong to the doctor service
    const base = `/api/v1/console/workspaces/${a.unitId}`;
    await http().get(`${base}/schedule`).set('Cookie', a.jar).expect(404);
    await http().get(`${base}/appointments`).set('Cookie', a.jar).expect(404);
    await http().get(`${base}/chats`).set('Cookie', a.jar).expect(404);
  });

  it('staff of a Hospital / Clinic get only front desk, doctors and reviews; the owner screens stay closed', async () => {
    expect([...PERMISSIONS_BY_KIND.facility]).toEqual(['frontdesk', 'doctors', 'reviews']);
    const a = await applied({ ...facilityForm, facilityName: 'Staff Test Clinic' });
    await decide(a.unitId, { decision: 'approve' }).expect(200);
    const base = `/api/v1/console/workspaces/${a.unitId}`;
    const make = (username: string, permissions: string[]) =>
      http()
        .post(`${base}/staff`)
        .set('Cookie', a.jar)
        .send({ name: `Staff ${username}`, username, password: STAFF_PASSWORD, permissions });
    await make('fac.desk', ['frontdesk']).expect(201);
    // a doctor's permission is not a facility permission
    await make('fac.bad', ['queue']).expect(400);
    const jar = cookieJar(
      await post('console/auth/login', { identifier: 'fac.desk', password: STAFF_PASSWORD }).expect(
        200,
      ),
    );
    const denied = async (r: request.Test) => {
      const res = await r;
      expect(res.status).toBe(403);
    };
    await denied(http().get(profileUrl(a.unitId)).set('Cookie', jar));
    await denied(
      http().put(profileUrl(a.unitId)).set('Cookie', jar).send({ profile: facilityForm }),
    );
    await denied(http().get(`${base}/staff`).set('Cookie', jar));
  });
});
