import {
  FacilityPageSchema,
  FacilityProfileSchema,
  SearchResponseSchema,
  SEARCH_GROUP_MAX,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';

/** Find a hospital or clinic: the list, its page with its doctors, and the one search box. */
describe('hospitals and clinics, public', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const CITY = 'pubville';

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
    city: CITY,
    isListed: true,
    isDemo: false,
    slugLocked: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
  const place = (name: string) => ({
    _id: new Types.ObjectId(),
    name,
    address: {
      line1: '1 Hospital Road',
      area: 'Vidyanagar',
      city: 'Pubville',
      state: 'Karnataka',
      pincode: '580021',
    },
    photos: [],
    isDemo: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const facility = (
    name: string,
    slug: string,
    placeId: Types.ObjectId,
    extra: Record<string, unknown> = {},
  ) => ({
    _id: new Types.ObjectId(),
    unitId: new Types.ObjectId(),
    slug,
    name,
    type: 'hospital',
    about: `About ${name}`,
    phone: '+919876543210',
    city: CITY,
    cityLabel: 'Pubville',
    state: 'Karnataka',
    area: 'Vidyanagar',
    addressLine: '1 Hospital Road',
    pincode: '580021',
    placeIds: [placeId],
    isListed: true,
    isDemo: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
  const link = (
    f: { unitId: Types.ObjectId },
    d: { _id: Types.ObjectId },
    placeId: Types.ObjectId,
    extra: Record<string, unknown> = {},
  ) => ({
    doctorId: d._id,
    doctorUnitId: new Types.ObjectId(),
    placeId,
    facilityUnitId: f.unitId,
    status: 'active',
    open: true,
    initiatedBy: 'facility',
    initiatedByAccountId: new Types.ObjectId(),
    frontDesk: 'none',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });

  const P1 = place('Sunrise Hospital');
  const P2 = place('Lotus Nursing Home');
  const P3 = place('Hidden Clinic');
  const SUNRISE = facility('Sunrise Hospital', 'sunrise-hospital-pubville', P1._id);
  const LOTUS = facility('Lotus Nursing Home', 'lotus-nursing-home-pubville', P2._id, {
    type: 'nursing_home',
    area: 'Gokul Road',
    addressLine: '9 Gokul Road',
    pincode: '580030',
  });
  const HIDDEN = facility('Hidden Clinic', 'hidden-clinic-pubville', P3._id, { isListed: false });
  const NOPLACE = facility('Placeless Clinic', 'placeless-clinic-pubville', P1._id, {
    placeIds: [],
  });
  const A = doctor('Pub Alpha', { consultFee: 30000, clinicIds: [] });
  const B = doctor('Pub Bravo');
  const C = doctor('Pub Charlie', { isListed: false });
  const D = doctor('Pub Delta');

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    await db.collection('clinics').insertMany([P1, P2, P3]);
    await db.collection('facilities').insertMany([SUNRISE, LOTUS, HIDDEN, NOPLACE]);
    await db.collection('doctors').insertMany([A, B, C, D]);
    await db.collection('affiliations').insertMany([
      link(SUNRISE, A, P1._id, { title: 'Consultant physician' }),
      link(SUNRISE, B, P1._id),
      link(SUNRISE, C, P1._id), // unlisted doctor: not counted, not shown
      link(SUNRISE, D, P1._id, { status: 'ended', open: false }), // ended link: not shown
      link(LOTUS, A, P2._id),
    ]);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const list = async (query: Record<string, string | number>) =>
    FacilityPageSchema.parse(
      (
        await http()
          .get('/api/v1/facilities')
          .query({ city: CITY, ...query })
          .expect(200)
      ).body,
    );
  const names = (page: { items: { name: string }[] }) => page.items.map((i) => i.name);

  it('lists only listed hospitals that have a place, A to Z, with how many doctors work there', async () => {
    const page = await list({});
    expect(names(page)).toEqual(['Lotus Nursing Home', 'Sunrise Hospital']);
    expect(page.total).toBe(2);
    expect(page.items.find((f) => f.slug === SUNRISE.slug)).toMatchObject({
      city: 'Pubville',
      state: 'Karnataka',
      addressLine: '1 Hospital Road, Vidyanagar',
      type: 'hospital',
      doctorCount: 2,
    });
    expect(page.items.find((f) => f.slug === LOTUS.slug)!.doctorCount).toBe(1);
  });

  it('finds by name, type, area, street, state and PIN; every word narrows', async () => {
    expect(names(await list({ q: 'sunrise' }))).toEqual(['Sunrise Hospital']);
    expect(names(await list({ q: 'nursing' }))).toEqual(['Lotus Nursing Home']);
    expect(names(await list({ q: 'nursing_home' }))).toEqual(['Lotus Nursing Home']);
    expect(names(await list({ q: 'gokul' }))).toEqual(['Lotus Nursing Home']);
    expect(names(await list({ q: '580030' }))).toEqual(['Lotus Nursing Home']);
    expect(names(await list({ q: 'karnataka hospital' }))).toEqual(['Sunrise Hospital']);
    expect(names(await list({ q: 'sunrise gokul' }))).toEqual([]);
    expect(names(await list({ q: 'hidden' }))).toEqual([]);
    expect(names(await list({ q: '.*' }))).toEqual([]);
  });

  it('filters by city and pages without repeating', async () => {
    expect((await list({ city: 'elsewhere' })).total).toBe(0);
    const first = await list({ limit: 1 });
    const second = await list({ limit: 1, cursor: first.nextCursor! });
    expect([...names(first), ...names(second)]).toEqual(['Lotus Nursing Home', 'Sunrise Hospital']);
    expect(second.nextCursor).toBeNull();
    await http().get('/api/v1/facilities').query({ cursor: 'garbage' }).expect(400);
    await http().get('/api/v1/facilities').query({ q: 'a' }).expect(400);
  });

  it('the page shows the places and the listed doctors who work there, with their titles', async () => {
    const res = await http().get(`/api/v1/facilities/${SUNRISE.slug}`).expect(200);
    const profile = FacilityProfileSchema.parse(res.body);
    expect(profile).toMatchObject({
      name: 'Sunrise Hospital',
      about: 'About Sunrise Hospital',
      doctorCount: 2,
    });
    expect(profile.places).toHaveLength(1);
    expect(profile.places[0]).toMatchObject({ name: 'Sunrise Hospital' });
    expect(profile.doctors.map((d) => [d.name, d.title])).toEqual([
      ['Pub Alpha', 'Consultant physician'],
      ['Pub Bravo', null],
    ]);
    // the doctor card, but never a review of the clinic itself, and no private fields
    expect(JSON.stringify(res.body)).not.toMatch(/registration|phone":"\+91\d{10}","registration/);
    expect(res.body).not.toHaveProperty('ratingSummary');
  });

  it('a doctor who unlists, or whose link ended, drops off the page, and returns with the link', async () => {
    await db.collection('doctors').updateOne({ _id: B._id }, { $set: { isListed: false } });
    let profile = FacilityProfileSchema.parse(
      (await http().get(`/api/v1/facilities/${SUNRISE.slug}`).expect(200)).body,
    );
    expect(profile.doctors.map((d) => d.name)).toEqual(['Pub Alpha']);
    expect(profile.doctorCount).toBe(1);
    await db.collection('doctors').updateOne({ _id: B._id }, { $set: { isListed: true } });
    profile = FacilityProfileSchema.parse(
      (await http().get(`/api/v1/facilities/${SUNRISE.slug}`).expect(200)).body,
    );
    expect(profile.doctors).toHaveLength(2);
  });

  it('an unknown, unlisted or malformed page is not found', async () => {
    await http().get('/api/v1/facilities/no-such-place').expect(404);
    await http().get(`/api/v1/facilities/${HIDDEN.slug}`).expect(404);
    await http().get('/api/v1/facilities/UPPER_case!').expect(404);
    await http().get('/api/v1/facilities/ab').expect(404);
  });

  it('one search box returns hospitals and clinics, and doctors, each a short list', async () => {
    const res = SearchResponseSchema.parse(
      (await http().get('/api/v1/search').query({ q: 'sunrise' }).expect(200)).body,
    );
    expect(res.facilities.map((f) => f.name)).toEqual(['Sunrise Hospital']);
    expect(res.doctors).toEqual([]);
    expect(res.labs).toEqual([]);

    const both = SearchResponseSchema.parse(
      (await http().get('/api/v1/search').query({ q: 'pub', city: CITY }).expect(200)).body,
    );
    expect(both.doctors.map((d) => d.name).sort()).toEqual(['Pub Alpha', 'Pub Bravo', 'Pub Delta']);
    expect(both.doctors.length).toBeLessThanOrEqual(SEARCH_GROUP_MAX);
    // "pub" also starts the city name, so both hospitals match
    expect(both.facilities.map((f) => f.name)).toEqual(['Lotus Nursing Home', 'Sunrise Hospital']);
    expect(both.facilities.find((f) => f.slug === LOTUS.slug)!.addressLine).toBe('9 Gokul Road');
    expect(both.labs).toEqual([]);

    await http().get('/api/v1/search').expect(400);
    await http().get('/api/v1/search').query({ q: 'a' }).expect(400);
  });

  it('a doctor page links each place that belongs to a listed hospital to its page', async () => {
    const own = place('Pub Alpha own practice');
    await db.collection('clinics').insertOne(own);
    await db.collection('clinics').updateOne({ _id: P1._id }, { $set: { unitId: SUNRISE.unitId } });
    await db.collection('clinics').updateOne({ _id: P3._id }, { $set: { unitId: HIDDEN.unitId } });
    await db
      .collection('doctors')
      .updateOne({ _id: A._id }, { $set: { clinicIds: [own._id, P1._id, P3._id] } });
    const res = await http()
      .get('/api/v1/doctors/' + A.slug)
      .expect(200);
    const clinics = res.body.clinics as {
      name: string;
      facility?: { slug: string; name: string } | null;
    }[];
    expect(clinics.map((c) => c.name)).toEqual([
      'Pub Alpha own practice',
      'Sunrise Hospital',
      'Hidden Clinic',
    ]);
    expect(clinics[0]!.facility).toBeUndefined();
    expect(clinics[1]!.facility).toEqual({ slug: SUNRISE.slug, name: 'Sunrise Hospital' });
    // a hospital that is not listed has no page to link to
    expect(clinics[2]!.facility).toBeUndefined();
  });

  it('is open to everyone: no sign-in needed', async () => {
    await http().get('/api/v1/facilities').expect(200);
    await http().get('/api/v1/search').query({ q: 'ab' }).expect(200);
  });
});
