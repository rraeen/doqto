import { FAVOURITES_MAX, FavouriteListSchema, MyDataExportSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

/** Saved doctors (PAT-14): private to the patient, safe to repeat, gone with the account. */
describe('saved doctors', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());

  const doctor = (name: string, extra: Record<string, unknown> = {}) => ({
    _id: new Types.ObjectId(),
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    name,
    languages: ['Hindi'],
    qualifications: [],
    specialties: ['general_physician'],
    registration: { council: 'KMC', number: `N-${name}`, year: 2010 },
    verification: { status: 'verified' },
    clinicIds: [],
    city: 'savedville',
    isListed: true,
    isDemo: false,
    slugLocked: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
  const A = doctor('Saved Alpha');
  const B = doctor('Saved Bravo');
  const HIDDEN = doctor('Saved Hidden', { isListed: false });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.collection('doctors').insertMany([A, B, HIDDEN]);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const id = (d: { _id: unknown }) => String(d._id);
  const list = async (auth: string) =>
    FavouriteListSchema.parse(
      (await http().get('/api/v1/me/favourites').set('Authorization', auth).expect(200)).body,
    ).items;
  const put = (auth: string, doctorId: string) =>
    http().put(`/api/v1/me/favourites/${doctorId}`).set('Authorization', auth);
  const del = (auth: string, doctorId: string) =>
    http().delete(`/api/v1/me/favourites/${doctorId}`).set('Authorization', auth);

  it('needs a signed-in patient', async () => {
    await http().get('/api/v1/me/favourites').expect(401);
    await http()
      .put(`/api/v1/me/favourites/${id(A)}`)
      .expect(401);
    await http()
      .delete(`/api/v1/me/favourites/${id(A)}`)
      .expect(401);
  });

  it('saves, lists newest first, and removes; repeating either changes nothing', async () => {
    const s = await login(app);
    expect(await list(s.auth)).toEqual([]);
    await put(s.auth, id(A)).expect(204);
    await put(s.auth, id(A)).expect(204);
    await put(s.auth, id(B)).expect(204);
    expect((await list(s.auth)).map((d) => d.name)).toEqual(['Saved Bravo', 'Saved Alpha']);
    expect(await db.collection('favourites').countDocuments({ doctorId: A._id })).toBe(1);
    await del(s.auth, id(A)).expect(204);
    await del(s.auth, id(A)).expect(204);
    expect((await list(s.auth)).map((d) => d.name)).toEqual(['Saved Bravo']);
  });

  it('a doctor who is not listed, or does not exist, cannot be saved', async () => {
    const s = await login(app);
    await put(s.auth, id(HIDDEN)).expect(404);
    await put(s.auth, new Types.ObjectId().toHexString()).expect(404);
    await put(s.auth, 'not-an-id').expect(404);
    await del(s.auth, 'not-an-id').expect(204);
  });

  it('a saved doctor who later unlists drops out of the list and returns when listed again', async () => {
    const s = await login(app);
    const C = doctor('Saved Charlie');
    await db.collection('doctors').insertOne(C);
    await put(s.auth, id(C)).expect(204);
    expect(await list(s.auth)).toHaveLength(1);
    await db.collection('doctors').updateOne({ _id: C._id }, { $set: { isListed: false } });
    expect(await list(s.auth)).toHaveLength(0);
    await db.collection('doctors').updateOne({ _id: C._id }, { $set: { isListed: true } });
    expect(await list(s.auth)).toHaveLength(1);
  });

  it('each patient has their own list, and nobody can read another’s', async () => {
    const one = await login(app);
    const two = await login(app);
    await put(one.auth, id(A)).expect(204);
    expect(await list(one.auth)).toHaveLength(1);
    expect(await list(two.auth)).toHaveLength(0);
    await del(two.auth, id(A)).expect(204);
    expect(await list(one.auth)).toHaveLength(1);
  });

  it('two saves at once leave one row', async () => {
    const s = await login(app);
    const results = await Promise.all([1, 2, 3, 4].map(() => put(s.auth, id(B))));
    expect(results.every((r) => r.status === 204)).toBe(true);
    expect(await list(s.auth)).toHaveLength(1);
  });

  it(`at most ${FAVOURITES_MAX} can be saved`, async () => {
    const s = await login(app);
    const me = (await http().get('/api/v1/me').set('Authorization', s.auth).expect(200)).body as {
      id: string;
    };
    await db.collection('favourites').insertMany(
      Array.from({ length: FAVOURITES_MAX }, () => ({
        userId: new Types.ObjectId(me.id),
        doctorId: new Types.ObjectId(),
        createdAt: new Date(),
      })),
    );
    await put(s.auth, id(A)).expect(409);
    // removing makes room
    const some = await db.collection('favourites').findOne({ userId: new Types.ObjectId(me.id) });
    await del(s.auth, String(some!.doctorId)).expect(204);
    await put(s.auth, id(A)).expect(204);
  });

  it('is part of "download my data" and is deleted with the account', async () => {
    const s = await login(app);
    await put(s.auth, id(A)).expect(204);
    const exported = MyDataExportSchema.parse(
      (await http().get('/api/v1/me/export').set('Authorization', s.auth).expect(200)).body,
    );
    expect(exported.favourites).toEqual([
      expect.objectContaining({ doctorId: id(A), name: 'Saved Alpha' }),
    ]);
    await http()
      .delete('/api/v1/me')
      .set('Authorization', s.auth)
      .send({ confirm: 'DELETE' })
      .expect(204);
    expect(
      await db
        .collection('favourites')
        .countDocuments({ userId: new Types.ObjectId((exported.profile as { id: string }).id) }),
    ).toBe(0);
  });
});
