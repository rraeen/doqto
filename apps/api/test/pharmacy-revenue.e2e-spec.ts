import { PharmacyRevenueSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.66.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

const form = {
  storeName: 'Revenue Test Pharmacy',
  ownerName: 'R Sharma',
  city: 'Bareilly',
  address: '12 Civil Lines, Bareilly 243001',
  drugLicenceNumber: 'UP-DL-8888',
  drugLicenceValidUntil: '2030-12-31',
  pharmacistName: 'A Sharma',
  pharmacistRegistrationNumber: 'PH-888',
  homeDelivery: true,
};

/** The revenue route over HTTP (PH-61): sign-in, who may, the answer's shape, bad ranges. */
describe('pharmacy revenue', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('rev');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    }
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    return cookieJar(res);
  }

  let ownerJar: string[];
  let outsiderJar: string[];
  let url: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    const adminJar = await account('Admin Person', true);
    ownerJar = await account('Shop Owner');
    outsiderJar = await account('Other Provider');
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({ applications: [{ kind: 'pharmacy', profile: form }] })
      .expect(201);
    const unitId = String((await db.collection('units').findOne({ name: form.storeName }))!._id);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    url = `/api/v1/console/workspaces/${unitId}/pharmacy/revenue`;
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('needs sign-in, and another provider is refused', async () => {
    await http().get(url).expect(401);
    await http().get(url).set('Cookie', outsiderJar).expect(403);
  });

  it('the owner gets the revenue of a new shop: zeros, every day of the range, no money owed', async () => {
    const res = await http()
      .get(`${url}?from=2026-11-01&to=2026-11-07&granularity=day`)
      .set('Cookie', ownerJar)
      .expect(200);
    const r = PharmacyRevenueSchema.parse(res.body);
    expect(r.periods).toHaveLength(7);
    expect(r.totals.deliveredSalesPaise).toBe(0);
    expect(r.payableNowPaise).toBe(0);
    expect(r.ended.total).toBe(0);
  });

  it('answers a default range and refuses a bad one', async () => {
    const ok = PharmacyRevenueSchema.parse(
      (await http().get(url).set('Cookie', ownerJar).expect(200)).body,
    );
    expect(ok.periods).toHaveLength(30);
    await http().get(`${url}?from=2020-01-01&to=2026-11-07`).set('Cookie', ownerJar).expect(400);
    await http().get(`${url}?from=2026-11-07&to=2026-11-01`).set('Cookie', ownerJar).expect(400);
    await http().get(`${url}?granularity=year`).set('Cookie', ownerJar).expect(400);
    await http().get(`${url}?sort=sales`).set('Cookie', ownerJar).expect(400);
  });
});
