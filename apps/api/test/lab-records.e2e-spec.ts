import {
  ApplicationListSchema,
  HealthRecordsPageSchema,
  LabBookingSchema,
  RecordFileLinkSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { createTestApp } from './app';
import { login, PDF, PNG, type Session } from './helpers';

/** ADR 0008: a lab report is also kept in the patient's own Records, and the patient can delete it. */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.72.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

describe('lab reports in the patient’s Records', () => {
  let app: INestApplication;
  let db: Connection;
  let ownerJar: string[];
  let unitId: string;
  let slug: string;
  let cbcId: string;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const lab = () => `/api/v1/console/workspaces/${unitId}/lab`;
  const pdf = { filename: 'cbc.pdf', contentType: 'application/pdf' };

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
      .updateOne(
        { email: admin },
        { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } },
      );
    const adminJar = cookieJar(
      await post('console/auth/login', { identifier: admin, password: PASSWORD }).expect(200),
    );

    const owner = nextEmail('labowner');
    await post('console/auth/register', {
      name: 'Owner',
      identifier: owner,
      password: PASSWORD,
    }).expect(201);
    ownerJar = cookieJar(
      await post('console/auth/verify', { identifier: owner, code: DEMO_CODE }).expect(200),
    );
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({
        applications: [
          {
            kind: 'lab',
            profile: {
              labName: 'Records Test Lab',
              ownerName: 'Asha Rao',
              city: 'Hubballi',
              address: '12 Main Road',
              registrationNumber: 'LAB-321',
              nablAccredited: false,
              homeCollection: true,
              testsOffered: 'CBC',
              turnaroundHours: 24,
            },
          },
        ],
      })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (
        await http()
          .get('/api/v1/platform/applications?kind=lab')
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    unitId = list.items.find((i) => i.applicant.email === owner)!.id;
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    cbcId = (
      (
        await http()
          .post(`${lab()}/tests`)
          .set('Cookie', ownerJar)
          .send({ name: 'CBC', pricePaise: 35000 })
          .expect(201)
      ).body as { id: string }
    ).id;
    slug = (await db.collection('labs').findOne({ name: 'Records Test Lab' }))!.slug as string;
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  /** A booking the lab has collected, ready for its report. */
  async function collected(patient: Session) {
    const sent = LabBookingSchema.parse(
      (
        await http()
          .post(`/api/v1/labs/${slug}/bookings`)
          .set('Authorization', patient.auth)
          .send({
            testIds: [cbcId],
            patientName: 'Ravi Kumar',
            mode: 'lab',
            date: addDays(istDate(), 1),
            window: 'morning',
            recordsConsent: true,
          })
          .expect(201)
      ).body,
    );
    const url = (s: string) => `${lab()}/bookings/${sent.id}/${s}`;
    await http()
      .post(url('decision'))
      .set('Cookie', ownerJar)
      .send({ decision: 'accept' })
      .expect(200);
    await http()
      .post(url('progress'))
      .set('Cookie', ownerJar)
      .send({ step: 'collected' })
      .expect(200);
    return { id: sent.id, url };
  }
  const records = async (patient: Session) =>
    HealthRecordsPageSchema.parse(
      (await http().get('/api/v1/me/records').set('Authorization', patient.auth).expect(200)).body,
    );

  it('the report appears in the patient’s Records, with the lab, the tests and the day', async () => {
    const patient = await login(app);
    const b = await collected(patient);
    expect((await records(patient)).total).toBe(0);

    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    const page = await records(patient);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      kind: 'lab',
      source: 'lab',
      labBookingId: b.id,
      title: 'CBC',
      doctorName: 'Records Test Lab',
      facility: 'Hubballi',
      date: addDays(istDate(), 1),
      status: 'completed',
      file: { contentType: 'application/pdf' },
    });
    const link = RecordFileLinkSchema.parse(
      (
        await http()
          .get(`/api/v1/me/records/${page.items[0]!.id}/file`)
          .set('Authorization', patient.auth)
          .expect(200)
      ).body,
    );
    expect(link.url).toEqual(expect.any(String));
  });

  it('nobody else sees it, and it cannot be opened or deleted by another patient', async () => {
    const patient = await login(app);
    const other = await login(app);
    const b = await collected(patient);
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    const id = (await records(patient)).items[0]!.id;
    expect((await records(other)).total).toBe(0);
    await http().get(`/api/v1/me/records/${id}/file`).set('Authorization', other.auth).expect(404);
    await http().delete(`/api/v1/me/records/${id}`).set('Authorization', other.auth).expect(404);
  });

  it('a replaced report updates the same copy instead of adding another', async () => {
    const patient = await login(app);
    const b = await collected(patient);
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    const first = (await records(patient)).items[0]!;
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PNG, { filename: 'cbc.png', contentType: 'image/png' })
      .expect(200);
    const page = await records(patient);
    expect(page.total).toBe(1);
    expect(page.items[0]!.id).toBe(first.id);
    expect(page.items[0]!.file.contentType).toBe('image/png');
  });

  it('the patient can delete it; it stays deleted when the lab replaces the report, and the lab booking keeps its report', async () => {
    const patient = await login(app);
    const b = await collected(patient);
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    const id = (await records(patient)).items[0]!.id;
    await http().delete(`/api/v1/me/records/${id}`).set('Authorization', patient.auth).expect(204);
    expect((await records(patient)).total).toBe(0);

    // The lab replaces the report: no copy comes back.
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    expect((await records(patient)).total).toBe(0);
    // The lab booking still has the report for the patient to download.
    const mine = LabBookingSchema.parse(
      (
        await http()
          .get(`/api/v1/me/lab-bookings/${b.id}`)
          .set('Authorization', patient.auth)
          .expect(200)
      ).body,
    );
    expect(mine.reportReady).toBe(true);
    await http()
      .get(`/api/v1/me/lab-bookings/${b.id}/report`)
      .set('Authorization', patient.auth)
      .expect(200);
  });

  it('deleting the account deletes the copy too', async () => {
    const patient = await login(app);
    const b = await collected(patient);
    await http()
      .put(b.url('report'))
      .set('Cookie', ownerJar)
      .field('reason', 'Corrected file')
      .attach('file', PDF, pdf)
      .expect(200);
    expect((await records(patient)).total).toBe(1);
    await http()
      .delete('/api/v1/me')
      .set('Authorization', patient.auth)
      .send({ confirm: 'DELETE' })
      .expect(204);
    const left = await db.collection('healthRecords').find({ title: 'CBC' }).toArray();
    // Other patients' copies remain; this patient's is gone.
    expect(left.every((r) => String(r.labBookingId) !== b.id)).toBe(true);
  });

  describe('"Save to my Records" for a report that has no copy', () => {
    const save = (patient: Session, id: string) =>
      http().post(`/api/v1/me/lab-bookings/${id}/records`).set('Authorization', patient.auth);

    it('copies an older report on request, and asking again changes nothing', async () => {
      const patient = await login(app);
      const b = await collected(patient);
      await http()
        .put(b.url('report'))
        .set('Cookie', ownerJar)
        .field('reason', 'Corrected file')
        .attach('file', PDF, pdf)
        .expect(200);
      // As if the report was uploaded before copies were made.
      await db
        .collection('healthRecords')
        .deleteMany({ labBookingId: { $exists: true }, title: 'CBC', userId: { $ne: null } });
      expect((await records(patient)).total).toBe(0);

      const made = (await save(patient, b.id).expect(200)).body as {
        id: string;
        source: string;
        title: string;
        doctorName: string;
      };
      expect(made).toMatchObject({ source: 'lab', title: 'CBC', doctorName: 'Records Test Lab' });
      expect((await records(patient)).total).toBe(1);
      const again = (await save(patient, b.id).expect(200)).body as { id: string };
      expect(again.id).toBe(made.id);
      expect((await records(patient)).total).toBe(1);
      // The saved file opens.
      await http()
        .get(`/api/v1/me/records/${made.id}/file`)
        .set('Authorization', patient.auth)
        .expect(200);
    });

    it('brings back a copy the patient deleted, and a later replacement then updates it', async () => {
      const patient = await login(app);
      const b = await collected(patient);
      await http()
        .put(b.url('report'))
        .set('Cookie', ownerJar)
        .field('reason', 'Corrected file')
        .attach('file', PDF, pdf)
        .expect(200);
      const id = (await records(patient)).items[0]!.id;
      await http()
        .delete(`/api/v1/me/records/${id}`)
        .set('Authorization', patient.auth)
        .expect(204);
      await http()
        .put(b.url('report'))
        .set('Cookie', ownerJar)
        .field('reason', 'Corrected file')
        .attach('file', PDF, pdf)
        .expect(200);
      expect((await records(patient)).total).toBe(0);

      await save(patient, b.id).expect(200);
      expect((await records(patient)).total).toBe(1);
      await http()
        .put(b.url('report'))
        .set('Cookie', ownerJar)
        .field('reason', 'Corrected file')
        .attach('file', PNG, { filename: 'c.png', contentType: 'image/png' })
        .expect(200);
      const page = await records(patient);
      expect(page.total).toBe(1);
      expect(page.items[0]!.file.contentType).toBe('image/png');
    });

    it('is not available for another patient’s booking or one with no report yet', async () => {
      const patient = await login(app);
      const other = await login(app);
      const b = await collected(patient);
      await save(patient, b.id).expect(404);
      await http()
        .put(b.url('report'))
        .set('Cookie', ownerJar)
        .field('reason', 'Corrected file')
        .attach('file', PDF, pdf)
        .expect(200);
      await save(other, b.id).expect(404);
      await http().post(`/api/v1/me/lab-bookings/${b.id}/records`).expect(401);
    });
  });
});
