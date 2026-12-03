import {
  ApplicationListSchema,
  LabBookingProblemsSchema,
  LabBookingSchema,
  LabProblemListSchema,
  LabProblemPageSchema,
  LabProblemSchema,
  LabTestSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const DAY = 86_400_000;
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.66.${Math.floor(seq / 250)}.${(++seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

describe('problems with a lab booking (LB-22)', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  let lab: { jar: string[]; unitId: string; slug: string; testId: string };
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function teamMember(set: Record<string, unknown>) {
    const identifier = nextEmail('team');
    await post('console/auth/register', { name: 'Team', identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    await db
      .collection('accounts')
      .updateOne({ email: identifier }, { $set: { ...set, totpConfirmedAt: new Date() } });
    return cookieJar(
      await post('console/auth/login', { identifier, password: PASSWORD }).expect(200),
    );
  }

  async function labOwner(name: string) {
    const identifier = nextEmail('labowner');
    await post('console/auth/register', { name: 'Owner', identifier, password: PASSWORD }).expect(201);
    const jar = cookieJar(
      await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200),
    );
    const profile = {
      labName: name,
      ownerName: 'Asha Rao',
      city: 'Hubballi',
      address: '12 Main Road, Hubballi 580020',
      registrationNumber: 'LAB-778',
      nablAccredited: true,
      homeCollection: true,
      testsOffered: 'CBC',
      turnaroundHours: 24,
    };
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', jar)
      .send({ applications: [{ kind: 'lab', profile }] })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (await http().get('/api/v1/platform/applications?kind=lab').set('Cookie', adminJar).expect(200))
        .body,
    );
    const unitId = list.items.find((i) => i.applicant.email === identifier)!.id;
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    return { jar, unitId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.syncIndexes();
    adminJar = await teamMember({ platformRole: 'admin' });
    const o = await labOwner('Problem Diagnostics');
    const test = LabTestSchema.parse(
      (
        await http()
          .post(`/api/v1/console/workspaces/${o.unitId}/lab/tests`)
          .set('Cookie', o.jar)
          .send({ name: 'Thyroid panel', pricePaise: 35000 })
          .expect(201)
      ).body,
    );
    const slug = (await db.collection('labs').findOne({ name: 'Problem Diagnostics' }))!
      .slug as string;
    lab = { ...o, slug, testId: test.id };
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  /** A booking the patient made, then moved to `status` that many days ago. */
  async function booking(patient: Session, status: string, daysAgo = 0) {
    const made = LabBookingSchema.parse(
      (
        await http()
          .post(`/api/v1/labs/${lab.slug}/bookings`)
          .set('Authorization', patient.auth)
          .send({
            testIds: [lab.testId],
            patientName: 'Ravi Kumar',
            mode: 'lab',
            date: addDays(istDate(), 1),
            window: 'morning',
            recordsConsent: true,
          })
          .expect(201)
      ).body,
    );
    if (status !== 'requested') {
      await db.collection('labBookings').updateOne({ _id: new Types.ObjectId(made.id) }, {
        $set: { status },
        $push: { statusHistory: { status, at: new Date(Date.now() - daysAgo * DAY) } },
      } as never);
    }
    return made;
  }
  const url = (id: string) => `/api/v1/me/lab-bookings/${id}/problems`;
  const report = (patient: Session, id: string, body: object) =>
    http().post(url(id)).set('Authorization', patient.auth).send(body);
  const read = async (patient: Session, id: string) =>
    LabBookingProblemsSchema.parse(
      (await http().get(url(id)).set('Authorization', patient.auth).expect(200)).body,
    );
  const resolve = (jar: string[], id: string, body: object) =>
    http().post(`/api/v1/platform/lab-problems/${id}/resolve`).set('Cookie', jar).send(body);

  it('takes a report only within 7 days of completion or expiry, from the owner', async () => {
    const patient = await login(app);
    const open = await booking(patient, 'requested');
    expect(await read(patient, open.id)).toEqual({ items: [], reportUntil: null });
    await report(patient, open.id, { kind: 'poor_service' }).expect(409);

    const old = await booking(patient, 'completed', 8);
    expect((await read(patient, old.id)).reportUntil).toBeNull();
    await report(patient, old.id, { kind: 'poor_service' }).expect(409);

    const lapsed = await booking(patient, 'expired', 6);
    expect((await read(patient, lapsed.id)).reportUntil).not.toBeNull();
    await report(patient, lapsed.id, { kind: 'late_sample' }).expect(200);

    const stranger = await login(app);
    await report(stranger, lapsed.id, { kind: 'wrong_report' }).expect(404);
    await http().get(url(lapsed.id)).set('Authorization', stranger.auth).expect(404);
  });

  it('accepts fixed reasons only, one open report for each booking and reason', async () => {
    const patient = await login(app);
    const done = await booking(patient, 'completed', 1);
    await report(patient, done.id, { kind: 'rude' }).expect(400);
    await report(patient, done.id, { kind: 'wrong_report', note: 'my result' }).expect(400);
    await report(patient, done.id, { kind: 'wrong_report' }).expect(200);
    await report(patient, done.id, { kind: 'wrong_report' }).expect(409);
    await report(patient, done.id, { kind: 'poor_service' }).expect(200);
    expect((await read(patient, done.id)).items.map((i) => i.kind).sort()).toEqual([
      'poor_service',
      'wrong_report',
    ]);
    const stored = await db
      .collection('labProblems')
      .find({ bookingId: new Types.ObjectId(done.id) })
      .toArray();
    expect(JSON.stringify(stored)).not.toMatch(/Thyroid|Ravi|my result/);
  });

  it('support closes each once with a note; the lab and the patient see the outcome', async () => {
    const patient = await login(app);
    const done = await booking(patient, 'completed');
    await report(patient, done.id, { kind: 'late_sample' }).expect(200);
    const queue = LabProblemPageSchema.parse(
      (
        await http()
          .get('/api/v1/platform/lab-problems?status=open&limit=50')
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    const mine = queue.items.find((i) => i.bookingId === done.id)!;
    expect(mine).toMatchObject({ labName: 'Problem Diagnostics', bookingCode: done.code });
    expect(JSON.stringify(queue)).not.toMatch(/Thyroid|Ravi/);

    await resolve(adminJar, mine.id, { outcome: 'refunded', note: 'Sorted out' }).expect(400);
    await resolve(adminJar, mine.id, { outcome: 'resolved', note: 'no' }).expect(400);
    const closed = LabProblemSchema.parse(
      (await resolve(adminJar, mine.id, { outcome: 'resolved', note: 'Spoke to the lab' }).expect(200))
        .body,
    );
    expect(closed).toMatchObject({ status: 'resolved', resolutionNote: 'Spoke to the lab' });
    await resolve(adminJar, mine.id, { outcome: 'rejected', note: 'Second try' }).expect(409);

    const seen = LabProblemListSchema.parse(
      (
        await http()
          .get(`/api/v1/console/workspaces/${lab.unitId}/lab/problems`)
          .set('Cookie', lab.jar)
          .expect(200)
      ).body,
    );
    expect(seen.items.find((i) => i.id === mine.id)).toMatchObject({
      status: 'resolved',
      resolutionNote: 'Spoke to the lab',
    });
    expect((await read(patient, done.id)).items[0]).toMatchObject({ status: 'resolved' });
    expect(
      await db.collection('auditLogs').countDocuments({ action: 'lab.problem_resolve' }),
    ).toBeGreaterThan(0);
    // Closed: the same reason can be reported again inside the window.
    await report(patient, done.id, { kind: 'late_sample' }).expect(200);
  });

  it('keeps another lab out, and limits the queue to the person’s zones', async () => {
    const patient = await login(app);
    const done = await booking(patient, 'completed');
    await report(patient, done.id, { kind: 'poor_service' }).expect(200);
    const id = (await read(patient, done.id)).items[0]!.id;

    const other = await labOwner('Other Diagnostics');
    await http()
      .get(`/api/v1/console/workspaces/${lab.unitId}/lab/problems`)
      .set('Cookie', other.jar)
      .expect(404);
    const own = await http()
      .get(`/api/v1/console/workspaces/${other.unitId}/lab/problems`)
      .set('Cookie', other.jar)
      .expect(200);
    expect(own.body).toEqual({ items: [] });

    const zone = (pin: string) =>
      db
        .collection('zones')
        .insertOne({ name: pin, nameKey: pin, city: 'Elsewhere', pincodes: [pin], active: true });
    const near = await zone('580020');
    const far = await zone('110001');
    const scoped = (zoneId: Types.ObjectId) =>
      teamMember({
        platformRoles: ['support'],
        platformScope: { mode: 'scoped', zoneIds: [String(zoneId)], shopUnitIds: [] },
      });
    const inside = await scoped(near.insertedId as Types.ObjectId);
    const outside = await scoped(far.insertedId as Types.ObjectId);
    await http().get(`/api/v1/platform/lab-problems/${id}`).set('Cookie', inside).expect(200);
    await http().get(`/api/v1/platform/lab-problems/${id}`).set('Cookie', outside).expect(404);
    await resolve(outside, id, { outcome: 'resolved', note: 'Not mine to close' }).expect(404);
    const hidden = await http().get('/api/v1/platform/lab-problems').set('Cookie', outside).expect(200);
    expect(hidden.body).toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it('an open report blocks account deletion until support closes it', async () => {
    const patient = await login(app);
    const done = await booking(patient, 'completed');
    await report(patient, done.id, { kind: 'poor_service' }).expect(200);
    const remove = () =>
      http().delete('/api/v1/me').set('Authorization', patient.auth).send({ confirm: 'DELETE' });
    const refused = await remove().expect(409);
    expect(JSON.stringify(refused.body)).toMatch(/1 open lab problem report/);
    const id = (await read(patient, done.id)).items[0]!.id;
    await resolve(adminJar, id, { outcome: 'rejected', note: 'Nothing to change' }).expect(200);
    await remove().expect(204);
  });
});
