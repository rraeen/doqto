import { ApiErrorSchema, DoctorSearchPageSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { istDate } from '../src/common/time/ist';
import { createTestApp } from './app';

/** Find a doctor: sort and filters (PAT-13). Nothing here can be paid for. */
describe('doctor search: sort and filters', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const CITY = 'filterville';
  const search = async (query: Record<string, string | number>) =>
    DoctorSearchPageSchema.parse(
      (
        await http()
          .get('/api/v1/doctors')
          .query({ city: CITY, ...query })
          .expect(200)
      ).body,
    );
  const names = (page: { items: { name: string }[] }) => page.items.map((i) => i.name);

  const doctor = (
    name: string,
    extra: Record<string, unknown>,
    ratingScore?: { count: number; score: number },
  ) => ({
    _id: new Types.ObjectId(),
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    name,
    languages: ['Hindi'],
    qualifications: [],
    specialties: ['general_physician'],
    registration: { council: 'KMC', number: `N-${name}`, year: 2010 },
    verification: { status: 'verified' },
    clinicIds: [],
    city: CITY,
    isListed: true,
    isDemo: false,
    slugLocked: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...(ratingScore
      ? {
          ratingSummary: {
            count: ratingScore.count,
            recommendPct: 90,
            waitTime: ratingScore.score,
            explanation: ratingScore.score,
            behaviour: ratingScore.score,
            facilities: ratingScore.score,
            valueForMoney: ratingScore.score,
            updatedAt: new Date(),
          },
        }
      : {}),
    ...extra,
  });

  const A = doctor(
    'Alpha Filter',
    { consultFee: 30000, experienceYears: 5, gender: 'male' },
    { count: 40, score: 4.8 },
  );
  const B = doctor(
    'Bravo Filter',
    { consultFee: 10000, experienceYears: 20, gender: 'female', languages: ['Hindi', 'English'] },
    { count: 12, score: 4.2 },
  );
  const C = doctor('Charlie Filter', {
    consultFee: 20000,
    experienceYears: 12,
    gender: 'female',
    languages: ['Kannada'],
  });
  const D = doctor('Delta Filter', { experienceYears: 2, gender: 'other' });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.collection('doctors').insertMany([A, B, C, D]);
    const today = istDate();
    const week = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      start: '09:00',
      end: '13:00',
      slotMinutes: 10,
      capacityPerSlot: 1,
    }));
    const schedule = (doctorId: Types.ObjectId, exceptions: object[] = []) => ({
      doctorId,
      clinicId: new Types.ObjectId(),
      weekly: week,
      exceptions,
      isActive: true,
      bookingWindowDays: 7,
      walkInShare: 0.3,
    });
    await db.collection('schedules').insertMany([
      schedule(A._id as Types.ObjectId),
      // B has hours every day but is on leave today
      schedule(B._id as Types.ObjectId, [{ date: today, type: 'leave' }]),
      // C has no hours today, only a custom block on the same day: it counts
      schedule(C._id as Types.ObjectId, [
        {
          date: today,
          type: 'custom',
          blocks: [{ start: '16:00', end: '18:00', slotMinutes: 10 }],
        },
      ]),
      // D has no schedule at all
    ]);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  it('no sort and no filter lists everyone; "best" is the same list', async () => {
    const plain = await search({});
    expect(plain.total).toBe(4);
    expect(names(await search({ sort: 'best' }))).toEqual(names(plain));
  });

  it('sorts by rating (rated doctors first), by fee (cheapest first, no fee last)', async () => {
    expect(names(await search({ sort: 'rating' }))).toEqual([
      'Alpha Filter',
      'Bravo Filter',
      // no counted rating: after, the more experienced first
      'Charlie Filter',
      'Delta Filter',
    ]);
    expect(names(await search({ sort: 'fee' }))).toEqual([
      'Bravo Filter',
      'Charlie Filter',
      'Alpha Filter',
      'Delta Filter',
    ]);
  });

  it('sort pages never repeat or skip a doctor', async () => {
    const first = DoctorSearchPageSchema.parse(
      (await http().get('/api/v1/doctors').query({ city: CITY, sort: 'fee', limit: 2 }).expect(200))
        .body,
    );
    const second = DoctorSearchPageSchema.parse(
      (
        await http()
          .get('/api/v1/doctors')
          .query({ city: CITY, sort: 'fee', limit: 2, cursor: first.nextCursor! })
          .expect(200)
      ).body,
    );
    expect([...names(first), ...names(second)]).toEqual([
      'Bravo Filter',
      'Charlie Filter',
      'Alpha Filter',
      'Delta Filter',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it('filters by fee, language, gender and experience, and they combine', async () => {
    expect(names(await search({ maxFee: 20000, sort: 'fee' }))).toEqual([
      'Bravo Filter',
      'Charlie Filter',
    ]);
    // a doctor with no fee set is not under any maximum
    expect(names(await search({ maxFee: 999999 }))).not.toContain('Delta Filter');
    expect(names(await search({ language: 'english' }))).toEqual(['Bravo Filter']);
    expect(names(await search({ language: 'Kannada' }))).toEqual(['Charlie Filter']);
    expect(names(await search({ gender: 'female', sort: 'fee' }))).toEqual([
      'Bravo Filter',
      'Charlie Filter',
    ]);
    expect(names(await search({ minExperience: 12, sort: 'fee' }))).toEqual([
      'Bravo Filter',
      'Charlie Filter',
    ]);
    expect(names(await search({ gender: 'female', minExperience: 15, maxFee: 15000 }))).toEqual([
      'Bravo Filter',
    ]);
    expect((await search({ language: 'Klingon' })).total).toBe(0);
  });

  it('"available today" keeps doctors with hours today who are not on leave', async () => {
    // A: normal hours. B: on leave today. C: a custom block today. D: no schedule.
    expect(names(await search({ availableToday: 'true', sort: 'fee' }))).toEqual([
      'Charlie Filter',
      'Alpha Filter',
    ]);
  });

  it('special characters in a language are plain text, not a pattern', async () => {
    expect((await search({ language: '.*' })).total).toBe(0);
    expect((await search({ language: '((' })).total).toBe(0);
  });

  it('nearest needs a location; there is no sort by payment and no unknown value', async () => {
    const res = await http()
      .get('/api/v1/doctors')
      .query({ city: CITY, sort: 'nearest' })
      .expect(400);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe('VALIDATION_FAILED');
    for (const sort of ['payment', 'fee_desc', 'bookingFee', '']) {
      await http().get('/api/v1/doctors').query({ city: CITY, sort }).expect(400);
    }
    for (const bad of [
      { maxFee: -1 },
      { maxFee: 'abc' },
      { minExperience: 0 },
      { gender: 'robot' },
      { availableToday: 'yes' },
    ]) {
      await http()
        .get('/api/v1/doctors')
        .query({ city: CITY, ...bad })
        .expect(400);
    }
  });
});
