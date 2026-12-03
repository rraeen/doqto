import {
  ApplicationListSchema,
  LabBookingSchema,
  LabConsoleBookingListSchema,
  LabConsoleBookingSchema,
  PERMISSIONS_BY_KIND,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection } from 'mongoose';
import request from 'supertest';
import { addDays, istDate } from '../src/common/time/ist';
import { createTestApp } from './app';
import { login, PDF } from './helpers';

/**
 * CON-17: the lab's four permissions one by one, and the field collector who sees only their own
 * pickups.
 */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const STAFF_PASSWORD = 'Temporary2026a';
const ZERO = '000000000000000000000000';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.71.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

const labForm = {
  labName: 'Collector Test Lab',
  ownerName: 'Asha Rao',
  city: 'Hubballi',
  address: '12 Main Road',
  registrationNumber: 'LAB-901',
  nablAccredited: false,
  homeCollection: true,
  testsOffered: 'CBC',
  turnaroundHours: 24,
};

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Action {
  name: string;
  method: Method;
  path: string;
  body?: object;
  file?: boolean;
  /** The permissions that open it. Absent: only the owner. */
  needs?: readonly string[];
}

const ACTIONS: Action[] = [
  {
    name: 'list bookings',
    method: 'get',
    path: 'lab/bookings',
    needs: ['bookings', 'collection', 'reports'],
  },
  {
    name: 'accept a request',
    method: 'post',
    path: `lab/bookings/${ZERO}/decision`,
    body: { decision: 'accept' },
    needs: ['bookings'],
  },
  {
    name: 'close a booking',
    method: 'post',
    path: `lab/bookings/${ZERO}/progress`,
    body: { step: 'completed' },
    needs: ['bookings'],
  },
  {
    name: 'note arrival',
    method: 'post',
    path: `lab/bookings/${ZERO}/progress`,
    body: { step: 'arrived' },
    needs: ['collection'],
  },
  {
    name: 'mark collected',
    method: 'post',
    path: `lab/bookings/${ZERO}/progress`,
    body: { step: 'collected' },
    needs: ['collection'],
  },
  {
    name: 'could not collect',
    method: 'post',
    path: `lab/bookings/${ZERO}/progress`,
    body: { step: 'no_show', reason: 'Address not found' },
    needs: ['collection'],
  },
  {
    name: 'start processing',
    method: 'post',
    path: `lab/bookings/${ZERO}/progress`,
    body: { step: 'processing' },
    needs: ['reports'],
  },
  {
    name: 'upload a report',
    method: 'put',
    path: `lab/bookings/${ZERO}/report`,
    file: true,
    needs: ['reports'],
  },
  // A collector cannot hand pickups out; the desk (bookings) can.
  {
    name: 'assign a collector',
    method: 'put',
    path: `lab/bookings/${ZERO}/assignee`,
    body: { accountId: null },
    needs: ['bookings'],
  },
  {
    name: 'list collectors',
    method: 'get',
    path: 'lab/collectors',
    needs: ['bookings', 'collection'],
  },
  { name: 'read the catalogue', method: 'get', path: 'lab/catalogue', needs: ['catalogue'] },
  {
    name: 'add a category',
    method: 'post',
    path: 'lab/categories',
    body: { name: 'Matrix' },
    needs: ['catalogue'],
  },
  {
    name: 'add a test',
    method: 'post',
    path: 'lab/tests',
    body: { name: 'Matrix test', pricePaise: 1000 },
    needs: ['catalogue'],
  },
  // Owner only. (A lab has no profile screen or API yet: that is the lab profile story.)
  { name: 'list staff', method: 'get', path: 'staff' },
  {
    name: 'add staff',
    method: 'post',
    path: 'staff',
    body: { name: 'Sneaky', username: 'sneaky.lab', password: STAFF_PASSWORD, permissions: [] },
  },
];

describe('CON-17 lab staff permissions and the field collector', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  let unitId: string;
  let slug: string;
  let testId: string;
  let ownerJar: string[];
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const base = () => `/api/v1/console/workspaces/${unitId}`;
  const isForbidden = (r: request.Response) =>
    r.status === 403 && (r.body as { error?: { code?: string } }).error?.code === 'FORBIDDEN';

  const call = (jar: string[], a: Action) => {
    const r = http()[a.method](`${base()}/${a.path}`).set('Cookie', jar);
    if (a.file) return r.attach('file', PDF, { filename: 'r.pdf', contentType: 'application/pdf' });
    return a.body ? r.send(a.body) : r;
  };
  async function staffWith(username: string, permissions: string[]) {
    const made = await http()
      .post(`${base()}/staff`)
      .set('Cookie', ownerJar)
      .send({ name: `Staff ${username}`, username, password: STAFF_PASSWORD, permissions })
      .expect(201);
    const res = await post('console/auth/login', {
      identifier: username,
      password: STAFF_PASSWORD,
    }).expect(200);
    return { jar: cookieJar(res), accountId: (made.body as { accountId: string }).accountId };
  }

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
      .send({ applications: [{ kind: 'lab', profile: labForm }] })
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
    const test = (
      await http()
        .post(`${base()}/lab/tests`)
        .set('Cookie', ownerJar)
        .send({ name: 'CBC', pricePaise: 35000, homeCollection: true })
        .expect(201)
    ).body as { id: string };
    testId = test.id;
    slug = (await db.collection('labs').findOne({ name: labForm.labName }))!.slug as string;
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('the matrix covers every permission a lab can grant', () => {
    const opened = new Set(ACTIONS.flatMap((a) => a.needs ?? []));
    expect(PERMISSIONS_BY_KIND.lab.filter((p) => !opened.has(p))).toEqual([]);
  });

  it.each(PERMISSIONS_BY_KIND.lab.map((p) => [p]))(
    'staff with only "%s" can use exactly what it opens',
    async (permission) => {
      const { jar } = await staffWith(`lab.only.${permission}`, [permission]);
      for (const a of ACTIONS) {
        const r = await call(jar, a);
        const allowed = a.needs?.includes(permission) ?? false;
        const label = `${a.name} (${a.method.toUpperCase()} ${a.path}) with only ${permission}: ${r.status}`;
        expect({ label, forbidden: isForbidden(r) }).toEqual({ label, forbidden: !allowed });
      }
    },
  );

  it('staff with no permission can use nothing', async () => {
    const { jar } = await staffWith('lab.only.nothing', []);
    for (const a of ACTIONS) {
      const r = await call(jar, a);
      expect({ name: a.name, forbidden: isForbidden(r) }).toEqual({
        name: a.name,
        forbidden: true,
      });
    }
  });

  describe('the field collector', () => {
    const bookingBody = (extra: object = {}) => ({
      testIds: [testId],
      patientName: 'Ravi Kumar',
      mode: 'lab',
      date: addDays(istDate(), 1),
      window: 'morning',
      recordsConsent: true,
      ...extra,
    });
    const book = async () => {
      const patient = await login(app);
      const sent = LabBookingSchema.parse(
        (
          await http()
            .post(`/api/v1/labs/${slug}/bookings`)
            .set('Authorization', patient.auth)
            .send(bookingBody())
            .expect(201)
        ).body,
      );
      await http()
        .post(`${base()}/lab/bookings/${sent.id}/decision`)
        .set('Cookie', ownerJar)
        .send({ decision: 'accept' })
        .expect(200);
      return { patient, id: sent.id };
    };
    const url = (id: string, suffix: string) => `${base()}/lab/bookings/${id}/${suffix}`;

    it('sees only their own pickups and cannot touch or reassign anyone else’s', async () => {
      const kiran = await staffWith('lab.kiran', ['collection']);
      const mine = await book();
      const theirs = await book();
      await http()
        .put(url(mine.id, 'assignee'))
        .set('Cookie', ownerJar)
        .send({ accountId: kiran.accountId })
        .expect(200);

      const seen = LabConsoleBookingListSchema.parse(
        (await http().get(`${base()}/lab/bookings`).set('Cookie', kiran.jar).expect(200)).body,
      );
      expect(seen.items.map((b) => b.id)).toEqual([mine.id]);
      // The owner still sees both.
      const all = LabConsoleBookingListSchema.parse(
        (await http().get(`${base()}/lab/bookings`).set('Cookie', ownerJar).expect(200)).body,
      );
      expect(all.items.map((b) => b.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]));

      // Someone else's pickup does not exist for them, even when they know its id.
      await http()
        .post(url(theirs.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'collected' })
        .expect(404);
      await http()
        .post(url(theirs.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'arrived' })
        .expect(404);
      // They cannot hand pickups out, not even their own to another person.
      const forbidden = await http()
        .put(url(mine.id, 'assignee'))
        .set('Cookie', kiran.jar)
        .send({ accountId: null });
      expect(forbidden.status).toBe(403);
    });

    it('notes the arrival without moving the booking, and keeps the first time', async () => {
      const kiran = await staffWith('lab.arrives', ['collection']);
      const b = await book();
      await http()
        .put(url(b.id, 'assignee'))
        .set('Cookie', ownerJar)
        .send({ accountId: kiran.accountId })
        .expect(200);
      const first = LabConsoleBookingSchema.parse(
        (
          await http()
            .post(url(b.id, 'progress'))
            .set('Cookie', kiran.jar)
            .send({ step: 'arrived' })
            .expect(200)
        ).body,
      );
      expect(first.status).toBe('accepted');
      expect(first.arrivedAt).toEqual(expect.any(String));
      const again = LabConsoleBookingSchema.parse(
        (
          await http()
            .post(url(b.id, 'progress'))
            .set('Cookie', kiran.jar)
            .send({ step: 'arrived' })
            .expect(200)
        ).body,
      );
      expect(again.arrivedAt).toBe(first.arrivedAt);
      const done = LabConsoleBookingSchema.parse(
        (
          await http()
            .post(url(b.id, 'progress'))
            .set('Cookie', kiran.jar)
            .send({ step: 'collected' })
            .expect(200)
        ).body,
      );
      expect(done.status).toBe('sample_collected');
      // After collection the arrival cannot be noted again.
      await http()
        .post(url(b.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'arrived' })
        .expect(409);
    });

    it('"could not collect" needs a reason, and the patient sees it', async () => {
      const kiran = await staffWith('lab.cannot', ['collection']);
      const b = await book();
      await http()
        .put(url(b.id, 'assignee'))
        .set('Cookie', ownerJar)
        .send({ accountId: kiran.accountId })
        .expect(200);
      await http()
        .post(url(b.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'no_show' })
        .expect(400);
      await http()
        .post(url(b.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'no_show', reason: 'ab' })
        .expect(400);
      // a reason only goes with "could not collect"
      await http()
        .post(url(b.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'collected', reason: 'No' + 'te' })
        .expect(400);
      const res = LabConsoleBookingSchema.parse(
        (
          await http()
            .post(url(b.id, 'progress'))
            .set('Cookie', kiran.jar)
            .send({ step: 'no_show', reason: 'Address not found' })
            .expect(200)
        ).body,
      );
      expect(res).toMatchObject({ status: 'no_show', rejectReason: 'Address not found' });
      const seenByPatient = LabBookingSchema.parse(
        (
          await http()
            .get(`/api/v1/me/lab-bookings/${b.id}`)
            .set('Authorization', b.patient.auth)
            .expect(200)
        ).body,
      );
      expect(seenByPatient).toMatchObject({ status: 'no_show', rejectReason: 'Address not found' });
    });

    it('report upload stays with the reports permission', async () => {
      const kiran = await staffWith('lab.noreport', ['collection']);
      const b = await book();
      await http()
        .put(url(b.id, 'assignee'))
        .set('Cookie', ownerJar)
        .send({ accountId: kiran.accountId })
        .expect(200);
      await http()
        .post(url(b.id, 'progress'))
        .set('Cookie', kiran.jar)
        .send({ step: 'collected' })
        .expect(200);
      await http()
        .put(url(b.id, 'report'))
        .set('Cookie', kiran.jar)
        .attach('file', PDF, { filename: 'r.pdf', contentType: 'application/pdf' })
        .expect(403);
    });
  });
});
