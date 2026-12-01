import { ApplicationListSchema, PERMISSIONS_BY_KIND } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';

/**
 * CON-16: every clinic permission, one by one. A staff member who has only that permission may use
 * exactly the actions it opens and gets 403 on everything else; the owner-only screens stay closed
 * even to a staff member who has every permission.
 */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const STAFF_PASSWORD = 'Temporary2026a';
const ZERO = '000000000000000000000000';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.70.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

const clinicForm = {
  displayName: 'Dr Permission Test',
  specialty: 'general_physician',
  qualifications: 'MBBS',
  registrationNumber: 'KMC-4455',
  registrationCouncil: 'Karnataka Medical Council',
  registrationYear: 2014,
  experienceYears: 9,
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580020',
  address: '5 Test Road',
  consultationFeeRupees: 300,
};

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Action {
  name: string;
  method: Method;
  path: string;
  body?: object;
  /** The permissions that open it. Absent: only the owner. */
  needs?: readonly string[];
}

const dayOrQueue = ['appointments', 'queue'] as const;
/** What each permission opens for a clinic. Keep in step with `requirePermission` calls in the API. */
const ACTIONS: Action[] = [
  { name: 'day sheet', method: 'get', path: 'appointments', needs: dayOrQueue },
  { name: 'waiting requests', method: 'get', path: 'appointments/waiting', needs: dayOrQueue },
  { name: 'upcoming visits', method: 'get', path: 'appointments/upcoming', needs: dayOrQueue },
  {
    name: 'accept a booking',
    method: 'post',
    path: `appointments/${ZERO}/confirm`,
    needs: ['appointments'],
  },
  {
    name: 'add a walk-in',
    method: 'post',
    path: 'appointments',
    body: { source: 'walk_in', patientName: 'Walk In', patientPhone: '+919845000001' },
    needs: ['queue'],
  },
  {
    name: 'check a patient in',
    method: 'post',
    path: 'queue/check-in',
    body: { appointmentId: ZERO, method: 'visit_code', code: '1234' },
    needs: ['queue'],
  },
  { name: 'call the next patient', method: 'post', path: 'queue/next', body: {}, needs: ['queue'] },
  { name: 'send the visit code', method: 'post', path: `queue/${ZERO}/send-otp`, needs: ['queue'] },
  { name: 'mark a no-show', method: 'post', path: `queue/${ZERO}/no-show`, needs: ['queue'] },
  {
    name: 'move in the queue',
    method: 'post',
    path: `queue/${ZERO}/move`,
    body: { beforeAppointmentId: ZERO },
    needs: ['queue'],
  },
  {
    name: 'set the live status',
    method: 'put',
    path: 'status',
    body: { state: 'in_clinic' },
    needs: ['queue'],
  },
  { name: 'read messages', method: 'get', path: 'chats', needs: ['messages'] },
  { name: 'open a conversation', method: 'get', path: `chats/${ZERO}`, needs: ['messages'] },
  {
    name: 'send a message',
    method: 'post',
    path: `chats/${ZERO}`,
    body: { text: 'Hello' },
    needs: ['messages'],
  },
  { name: 'read the schedule', method: 'get', path: 'schedule', needs: ['schedule'] },
  {
    name: 'change the schedule',
    method: 'put',
    path: 'schedule',
    body: {
      weekly: [{ day: 1, start: '09:00', end: '12:00', slotMinutes: 10 }],
      exceptions: [],
      bookingWindowDays: 7,
      walkInShare: 0.3,
      isActive: true,
    },
    needs: ['schedule'],
  },
  // Owner only: never reachable by staff, whatever they were given.
  { name: 'read the profile', method: 'get', path: 'profile' },
  { name: 'save the profile', method: 'put', path: 'profile', body: { profile: clinicForm } },
  { name: 'withdraw the profile change', method: 'delete', path: 'profile' },
  { name: 'list staff', method: 'get', path: 'staff' },
  {
    name: 'add staff',
    method: 'post',
    path: 'staff',
    body: {
      name: 'Sneaky One',
      username: 'sneaky.perm',
      password: STAFF_PASSWORD,
      permissions: [],
    },
  },
];

describe('CON-16 clinic staff permissions, one by one', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  let unitId: string;
  let ownerJar: string[];
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const base = () => `/api/v1/console/workspaces/${unitId}`;

  const call = (jar: string[], a: Action) => {
    const r = http()[a.method](`${base()}/${a.path}`).set('Cookie', jar);
    return a.body ? r.send(a.body) : r;
  };
  async function staffWith(username: string, permissions: string[]) {
    await http()
      .post(`${base()}/staff`)
      .set('Cookie', ownerJar)
      .send({ name: `Staff ${username}`, username, password: STAFF_PASSWORD, permissions })
      .expect(201);
    const res = await post('console/auth/login', {
      identifier: username,
      password: STAFF_PASSWORD,
    }).expect(200);
    return cookieJar(res);
  }
  const isForbidden = (r: request.Response) =>
    r.status === 403 && (r.body as { error?: { code?: string } }).error?.code === 'FORBIDDEN';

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

    const owner = nextEmail('owner');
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
      .send({ applications: [{ kind: 'clinic', profile: clinicForm }] })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (await http().get('/api/v1/platform/applications').set('Cookie', adminJar).expect(200)).body,
    );
    unitId = list.items.find((i) => i.applicant.email === owner)!.id;
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('the matrix covers every permission a clinic can grant', () => {
    const opened = new Set(ACTIONS.flatMap((a) => a.needs ?? []));
    // "reviews" opens a screen only; the reviews API arrives with the clinic reviews story (CON-13).
    const withoutApi = PERMISSIONS_BY_KIND.doctor.filter((p) => !opened.has(p));
    expect(withoutApi).toEqual(['reviews']);
  });

  it.each(PERMISSIONS_BY_KIND.doctor.map((p) => [p]))(
    'staff with only "%s" can use exactly what it opens',
    async (permission) => {
      const jar = await staffWith(`only.${permission}`, [permission]);
      for (const a of ACTIONS) {
        const r = await call(jar, a);
        const allowed = a.needs?.includes(permission) ?? false;
        const label = `${a.name} (${a.method.toUpperCase()} ${a.path}) with only ${permission}: ${r.status}`;
        if (allowed)
          expect({ label, forbidden: isForbidden(r) }).toEqual({ label, forbidden: false });
        else expect({ label, forbidden: isForbidden(r) }).toEqual({ label, forbidden: true });
      }
    },
  );

  it('staff with no permission can use nothing', async () => {
    const jar = await staffWith('only.nothing', []);
    for (const a of ACTIONS) {
      const r = await call(jar, a);
      expect({ name: a.name, forbidden: isForbidden(r) }).toEqual({
        name: a.name,
        forbidden: true,
      });
    }
  });

  it('staff with every permission still cannot reach the owner-only screens', async () => {
    const jar = await staffWith('every.thing', [...PERMISSIONS_BY_KIND.doctor]);
    for (const a of ACTIONS.filter((x) => !x.needs)) {
      const r = await call(jar, a);
      expect({ name: a.name, forbidden: isForbidden(r) }).toEqual({
        name: a.name,
        forbidden: true,
      });
    }
    // and what they were given works
    for (const a of ACTIONS.filter((x) => x.needs)) {
      const r = await call(jar, a);
      expect({ name: a.name, forbidden: isForbidden(r) }).toEqual({
        name: a.name,
        forbidden: false,
      });
    }
  });

  it('the owner is never turned away', async () => {
    for (const a of ACTIONS.filter((x) => x.method === 'get' || x.name === 'read the schedule')) {
      const r = await call(ownerJar, a);
      expect({ name: a.name, forbidden: isForbidden(r) }).toEqual({
        name: a.name,
        forbidden: false,
      });
    }
  });
});
