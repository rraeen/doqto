import { MY_ADDRESSES_MAX, PharmacyAddressListSchema, PharmacyAddressSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

/** The patient's saved addresses over HTTP (PH-41): sign-in, privacy, default rules, the limit. */
describe('pharmacy addresses', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const ADDR = '/api/v1/me/addresses';

  const body = (extra: Record<string, unknown> = {}) => ({
    label: 'Home',
    name: 'Asha Rao',
    phone: '+919876543210',
    line1: '12 Market Road',
    city: 'Lucknow',
    state: 'Uttar Pradesh',
    pincode: '226001',
    ...extra,
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('needs a signed-in patient on every route', async () => {
    const id = 'a'.repeat(24);
    await http().get(ADDR).expect(401);
    await http().post(ADDR).send(body()).expect(401);
    await http().patch(`${ADDR}/${id}`).send({ label: 'x' }).expect(401);
    await http().delete(`${ADDR}/${id}`).expect(401);
  });

  it('adds, edits, lists and deletes; every answer has the contract shape', async () => {
    const s = await login(app);
    const first = PharmacyAddressSchema.parse(
      (await http().post(ADDR).set('Authorization', s.auth).send(body()).expect(201)).body,
    );
    expect(first.isDefault).toBe(true);
    const second = PharmacyAddressSchema.parse(
      (
        await http()
          .post(ADDR)
          .set('Authorization', s.auth)
          .send(body({ label: 'Work', isDefault: true }))
          .expect(201)
      ).body,
    );
    expect(second.isDefault).toBe(true);

    const list = PharmacyAddressListSchema.parse(
      (await http().get(ADDR).set('Authorization', s.auth).expect(200)).body,
    );
    expect(list.items.map((a) => [a.label, a.isDefault])).toEqual([
      ['Work', true],
      ['Home', false],
    ]);

    const edited = PharmacyAddressSchema.parse(
      (
        await http()
          .patch(`${ADDR}/${first.id}`)
          .set('Authorization', s.auth)
          .send({ line2: 'Gate 2', isDefault: true })
          .expect(200)
      ).body,
    );
    expect(edited).toMatchObject({ line2: 'Gate 2', isDefault: true });

    await http().delete(`${ADDR}/${first.id}`).set('Authorization', s.auth).expect(204);
    const after = PharmacyAddressListSchema.parse(
      (await http().get(ADDR).set('Authorization', s.auth).expect(200)).body,
    );
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({ id: second.id, isDefault: true });
  });

  it('validates, keeps patients apart, and stops at the limit', async () => {
    const a = await login(app);
    const b = await login(app);
    await http()
      .post(ADDR)
      .set('Authorization', a.auth)
      .send(body({ pincode: '12345' }))
      .expect(400);
    const mine = PharmacyAddressSchema.parse(
      (await http().post(ADDR).set('Authorization', a.auth).send(body()).expect(201)).body,
    );
    await http()
      .patch(`${ADDR}/${mine.id}`)
      .set('Authorization', b.auth)
      .send({ label: 'Stolen' })
      .expect(404);
    await http().delete(`${ADDR}/${mine.id}`).set('Authorization', b.auth).expect(404);
    expect(
      PharmacyAddressListSchema.parse(
        (await http().get(ADDR).set('Authorization', b.auth).expect(200)).body,
      ).items,
    ).toEqual([]);

    for (let i = 1; i < MY_ADDRESSES_MAX; i += 1) {
      await http()
        .post(ADDR)
        .set('Authorization', a.auth)
        .send(body({ label: 'L' + i }))
        .expect(201);
    }
    await http().post(ADDR).set('Authorization', a.auth).send(body()).expect(409);
  });
});
