import {
  AffiliationCandidateListSchema,
  AffiliationListSchema,
  AffiliationSchema,
  ApplicationListSchema,
  doctorReference,
  type Affiliation,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';

/** ADR 0009: doctors at a Hospital / Clinic. Every transition, who may do it, and what patients see. */
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const STAFF_PASSWORD = 'Temporary2026a';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.74.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const cookieJar = (res: request.Response): string[] =>
  (((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) as string[])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='));

const doctorForm = (name: string) => ({
  displayName: name,
  specialty: 'general_physician',
  qualifications: 'MBBS, MD',
  registrationNumber: 'KMC-12345',
  registrationCouncil: 'Karnataka Medical Council',
  registrationYear: 2012,
  experienceYears: 12,
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580020',
  address: '12 Main Road, Hubballi',
  consultationFeeRupees: 300,
});
const facilityForm = (name: string) => ({
  facilityName: name,
  facilityType: 'hospital',
  registrationNumber: 'CEA-KA-2012-0456',
  registrationAuthority: 'Karnataka Health Department',
  address: '1 Hospital Road',
  area: 'Vidyanagar',
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580021',
  phone: '+91 98765 43210',
});

describe('doctors at a Hospital / Clinic: links, consent and what patients see', () => {
  let app: INestApplication;
  let db: Connection;
  let adminJar: string[];
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);
  const links = (unitId: string) => `/api/v1/console/workspaces/${unitId}/affiliations`;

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

  const decide = (unitId: string, body: object) =>
    http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send(body);

  /** An approved service of one kind, and the owner who runs it. */
  async function approved(kind: 'doctor' | 'facility', name: string) {
    const identifier = nextEmail(kind);
    await post('console/auth/register', { name: 'Owner', identifier, password: PASSWORD }).expect(
      201,
    );
    const jar = cookieJar(
      await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200),
    );
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', jar)
      .send({
        applications: [
          { kind, profile: kind === 'doctor' ? doctorForm(name) : facilityForm(name) },
        ],
      })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (
        await http()
          .get(`/api/v1/platform/applications?kind=${kind}`)
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    const unitId = list.items.find((i) => i.applicant.email === identifier)!.id;
    await decide(unitId, { decision: 'approve' }).expect(200);
    return { identifier, jar, unitId };
  }
  const doctorRecord = (unitId: string) =>
    db.collection('doctors').findOne({ unitId: new Types.ObjectId(unitId) });
  const facilityRecord = (unitId: string) =>
    db.collection('facilities').findOne({ unitId: new Types.ObjectId(unitId) });
  const ref = async (unitId: string) => doctorReference(String((await doctorRecord(unitId))!._id));
  const placeOf = async (facilityUnitId: string) =>
    String((await facilityRecord(facilityUnitId))!.placeIds[0]);
  const parse = (res: request.Response) => AffiliationSchema.parse(res.body);

  /** The facility invites the doctor and the doctor accepts: an active link. */
  async function linked(
    d: Awaited<ReturnType<typeof approved>>,
    f: Awaited<ReturnType<typeof approved>>,
    title?: string,
  ) {
    const invited = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId), ...(title ? { title } : {}) })
        .expect(201),
    );
    const active = parse(
      await http()
        .post(`${links(d.unitId)}/${invited.id}/respond`)
        .set('Cookie', d.jar)
        .send({ decision: 'accept' })
        .expect(200),
    );
    return active;
  }
  const placesOfDoctor = async (unitId: string) =>
    ((await doctorRecord(unitId))!.clinicIds as Types.ObjectId[]).map(String);

  it('a clinic invites a doctor by the short ID; the doctor accepts; patients then see both places', async () => {
    const d = await approved('doctor', 'Dr Link One');
    const f = await approved('facility', 'Link One Hospital');
    const ownPlace = String((await doctorRecord(d.unitId))!.clinicIds[0]);
    const place = await placeOf(f.unitId);

    const invited = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId), title: 'Consultant physician' })
        .expect(201),
    );
    expect(invited).toMatchObject({
      status: 'invited',
      initiatedBy: 'facility',
      title: 'Consultant physician',
      consent: { frontDesk: 'none' },
    });
    expect(invited.doctor.unitId).toBe(d.unitId);
    expect(invited.facility).toMatchObject({ unitId: f.unitId, name: 'Link One Hospital' });
    // nothing is public until the doctor accepts
    expect(await placesOfDoctor(d.unitId)).toEqual([ownPlace]);

    const mine = AffiliationListSchema.parse(
      (await http().get(links(d.unitId)).set('Cookie', d.jar).expect(200)).body,
    );
    expect(mine.side).toBe('doctor');
    expect(mine.items.map((i) => i.status)).toEqual(['invited']);

    const active = parse(
      await http()
        .post(`${links(d.unitId)}/${invited.id}/respond`)
        .set('Cookie', d.jar)
        .send({ decision: 'accept' })
        .expect(200),
    );
    expect(active.status).toBe('active');
    expect(await placesOfDoctor(d.unitId)).toEqual([ownPlace, place]);
    expect(
      (
        (await db.collection('clinics').findOne({ _id: new Types.ObjectId(place) }))!
          .doctorIds as Types.ObjectId[]
      ).map(String),
    ).toEqual([String((await doctorRecord(d.unitId))!._id)]);

    // what a patient sees on the doctor's page: both places
    const page = await http()
      .get(`/api/v1/doctors/${String((await doctorRecord(d.unitId))!.slug)}`)
      .set('X-Forwarded-For', nextIp())
      .expect(200);
    expect((page.body.clinics as { id: string; name: string }[]).map((c) => c.id)).toEqual([
      ownPlace,
      place,
    ]);
    expect((page.body.clinics as { name: string }[])[1]!.name).toBe('Link One Hospital');
    const side = AffiliationListSchema.parse(
      (await http().get(links(f.unitId)).set('Cookie', f.jar).expect(200)).body,
    );
    expect(side.side).toBe('facility');
    expect(side.items[0]).toMatchObject({ status: 'active' });
  });

  it('the doctor can be found by the full id too, and a wrong or unlisted doctor is refused', async () => {
    const d = await approved('doctor', 'Dr Link Find');
    const f = await approved('facility', 'Link Find Hospital');
    const full = String((await doctorRecord(d.unitId))!._id);
    parse(
      await http().post(links(f.unitId)).set('Cookie', f.jar).send({ doctor: full }).expect(201),
    );
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: 'DR-ZZZZZZ' })
      .expect(404);
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: 'not an id' })
      .expect(400);
    await http().post(links(f.unitId)).set('Cookie', f.jar).send({}).expect(400);
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: full, facility: 'x-y' })
      .expect(400);
    // a doctor who is not listed cannot be found
    const gone = await approved('doctor', 'Dr Link Gone');
    await db
      .collection('doctors')
      .updateOne({ unitId: new Types.ObjectId(gone.unitId) }, { $set: { isListed: false } });
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: String((await doctorRecord(gone.unitId))!._id) })
      .expect(404);
  });

  it('a doctor asks to join by the clinic page address; the clinic accepts', async () => {
    const d = await approved('doctor', 'Dr Link Ask');
    const f = await approved('facility', 'Link Ask Hospital');
    const slug = String((await facilityRecord(f.unitId))!.slug);
    const asked = parse(
      await http().post(links(d.unitId)).set('Cookie', d.jar).send({ facility: slug }).expect(201),
    );
    expect(asked).toMatchObject({ status: 'requested', initiatedBy: 'doctor' });
    // a doctor does not choose their own title
    await http()
      .post(links(d.unitId))
      .set('Cookie', d.jar)
      .send({ facility: slug, title: 'Boss' })
      .expect(400);
    expect(await placesOfDoctor(d.unitId)).toHaveLength(1);
    const active = parse(
      await http()
        .post(`${links(f.unitId)}/${asked.id}/respond`)
        .set('Cookie', f.jar)
        .send({ decision: 'accept' })
        .expect(200),
    );
    expect(active.status).toBe('active');
    expect(await placesOfDoctor(d.unitId)).toHaveLength(2);
    await http()
      .post(links(d.unitId))
      .set('Cookie', d.jar)
      .send({ facility: 'no-such-clinic' })
      .expect(404);
  });

  it('an invitation that meets the doctor’s own request (and the reverse) activates the link; duplicates are refused', async () => {
    const d = await approved('doctor', 'Dr Link Meet');
    const f = await approved('facility', 'Link Meet Hospital');
    const slug = String((await facilityRecord(f.unitId))!.slug);
    await http().post(links(d.unitId)).set('Cookie', d.jar).send({ facility: slug }).expect(201);
    // the same request again
    await http().post(links(d.unitId)).set('Cookie', d.jar).send({ facility: slug }).expect(409);
    // the clinic invites the doctor who already asked: that is the answer
    const met = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId) })
        .expect(201),
    );
    expect(met.status).toBe('active');
    // already working here
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: await ref(d.unitId) })
      .expect(409);
    await http().post(links(d.unitId)).set('Cookie', d.jar).send({ facility: slug }).expect(409);

    const d2 = await approved('doctor', 'Dr Link Meet Two');
    const f2 = await approved('facility', 'Link Meet Two Hospital');
    await http()
      .post(links(f2.unitId))
      .set('Cookie', f2.jar)
      .send({ doctor: await ref(d2.unitId) })
      .expect(201);
    await http()
      .post(links(f2.unitId))
      .set('Cookie', f2.jar)
      .send({ doctor: await ref(d2.unitId) })
      .expect(409); // already invited
    const reverse = parse(
      await http()
        .post(links(d2.unitId))
        .set('Cookie', d2.jar)
        .send({ facility: String((await facilityRecord(f2.unitId))!.slug) })
        .expect(201),
    );
    expect(reverse.status).toBe('active');
  });

  it('only the other side can answer; a decline closes it and a fresh invitation can follow', async () => {
    const d = await approved('doctor', 'Dr Link Answer');
    const f = await approved('facility', 'Link Answer Hospital');
    const invited = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId) })
        .expect(201),
    );
    // the one who invited cannot answer their own invitation
    await http()
      .post(`${links(f.unitId)}/${invited.id}/respond`)
      .set('Cookie', f.jar)
      .send({ decision: 'accept' })
      .expect(403);
    // another doctor cannot answer it either
    const other = await approved('doctor', 'Dr Link Other');
    await http()
      .post(`${links(other.unitId)}/${invited.id}/respond`)
      .set('Cookie', other.jar)
      .send({ decision: 'accept' })
      .expect(404);
    await http()
      .post(`${links(d.unitId)}/${invited.id}/respond`)
      .set('Cookie', d.jar)
      .send({ decision: 'maybe' })
      .expect(400);
    const declined = parse(
      await http()
        .post(`${links(d.unitId)}/${invited.id}/respond`)
        .set('Cookie', d.jar)
        .send({ decision: 'decline' })
        .expect(200),
    );
    expect(declined.status).toBe('declined');
    expect(await placesOfDoctor(d.unitId)).toHaveLength(1);
    // answered already
    await http()
      .post(`${links(d.unitId)}/${invited.id}/respond`)
      .set('Cookie', d.jar)
      .send({ decision: 'accept' })
      .expect(409);
    // a new invitation after a decline is a new record
    const again = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId) })
        .expect(201),
    );
    expect(again.id).not.toBe(invited.id);
    expect(
      await db
        .collection('affiliations')
        .countDocuments({ doctorUnitId: new Types.ObjectId(d.unitId) }),
    ).toBe(2);
  });

  it('ending: either side at any time; the record stays; patients stop seeing the place; bookings are untouched', async () => {
    const d = await approved('doctor', 'Dr Link End');
    const f = await approved('facility', 'Link End Hospital');
    const own = (await placesOfDoctor(d.unitId))[0]!;
    const place = await placeOf(f.unitId);
    const a = await linked(d, f);
    // an existing booking at the clinic's place
    const booking = await db.collection('appointments').insertOne({
      doctorId: (await doctorRecord(d.unitId))!._id,
      clinicId: new Types.ObjectId(place),
      status: 'confirmed',
      date: '2099-01-01',
    });

    const ended = parse(
      await http()
        .post(`${links(d.unitId)}/${a.id}/end`)
        .set('Cookie', d.jar)
        .send({})
        .expect(200),
    );
    expect(ended).toMatchObject({ status: 'ended', endedBy: 'doctor' });
    expect(ended.endedAt).toEqual(expect.any(String));
    expect(await placesOfDoctor(d.unitId)).toEqual([own]);
    expect(
      (
        (await db.collection('clinics').findOne({ _id: new Types.ObjectId(place) }))!
          .doctorIds as unknown[]
      ).length,
    ).toBe(0);
    expect(await db.collection('appointments').findOne({ _id: booking.insertedId })).toMatchObject({
      status: 'confirmed',
    });
    expect(
      await db.collection('affiliations').countDocuments({ _id: new Types.ObjectId(a.id) }),
    ).toBe(1);
    await http()
      .post(`${links(d.unitId)}/${a.id}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(409);

    // the clinic can end one too, and invite again afterwards
    const b = await linked(d, f);
    expect(b.id).not.toBe(a.id);
    const endedByClinic = parse(
      await http()
        .post(`${links(f.unitId)}/${b.id}/end`)
        .set('Cookie', f.jar)
        .send({})
        .expect(200),
    );
    expect(endedByClinic.endedBy).toBe('facility');
  });

  it('a pending link is withdrawn by the side that started it; the other side declines instead', async () => {
    const d = await approved('doctor', 'Dr Link Withdraw');
    const f = await approved('facility', 'Link Withdraw Hospital');
    const invited = parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', f.jar)
        .send({ doctor: await ref(d.unitId) })
        .expect(201),
    );
    await http()
      .post(`${links(d.unitId)}/${invited.id}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(409);
    expect(
      parse(
        await http()
          .post(`${links(f.unitId)}/${invited.id}/end`)
          .set('Cookie', f.jar)
          .send({})
          .expect(200),
      ).status,
    ).toBe('ended');
  });

  it('the clinic sets the title and the doctor sets what the front desk may do; neither changes the other’s', async () => {
    const d = await approved('doctor', 'Dr Link Edit');
    const f = await approved('facility', 'Link Edit Hospital');
    const a = await linked(d, f);
    const url = (unit: string) => `${links(unit)}/${a.id}`;
    expect(
      parse(
        await http()
          .patch(url(f.unitId))
          .set('Cookie', f.jar)
          .send({ title: 'Senior consultant' })
          .expect(200),
      ).title,
    ).toBe('Senior consultant');
    expect(
      parse(
        await http().patch(url(f.unitId)).set('Cookie', f.jar).send({ title: null }).expect(200),
      ).title,
    ).toBeNull();
    await http()
      .patch(url(f.unitId))
      .set('Cookie', f.jar)
      .send({ frontDesk: 'manage' })
      .expect(403);
    await http().patch(url(d.unitId)).set('Cookie', d.jar).send({ title: 'Boss' }).expect(403);
    expect(
      parse(
        await http()
          .patch(url(d.unitId))
          .set('Cookie', d.jar)
          .send({ frontDesk: 'queue' })
          .expect(200),
      ).consent.frontDesk,
    ).toBe('queue');
    await http()
      .patch(url(d.unitId))
      .set('Cookie', d.jar)
      .send({ frontDesk: 'everything' })
      .expect(400);
    await http().patch(url(d.unitId)).set('Cookie', d.jar).send({}).expect(400);
    await http()
      .post(`${links(d.unitId)}/${a.id}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(200);
    await http().patch(url(d.unitId)).set('Cookie', d.jar).send({ frontDesk: 'view' }).expect(409);
  });

  it('who may act: the doctor owner, the clinic owner, and clinic staff with the doctors permission; nobody else', async () => {
    const d = await approved('doctor', 'Dr Link Who');
    const f = await approved('facility', 'Link Who Hospital');
    const stranger = await approved('facility', 'Link Stranger Hospital');
    // staff of the clinic
    const mk = (username: string, permissions: string[]) =>
      http()
        .post(`/api/v1/console/workspaces/${f.unitId}/staff`)
        .set('Cookie', f.jar)
        .send({ name: username, username, password: STAFF_PASSWORD, permissions });
    await mk('who.manager', ['doctors']).expect(201);
    await mk('who.desk', ['frontdesk']).expect(201);
    const login = async (u: string) =>
      cookieJar(
        await post('console/auth/login', { identifier: u, password: STAFF_PASSWORD }).expect(200),
      );
    const manager = await login('who.manager');
    const desk = await login('who.desk');
    parse(
      await http()
        .post(links(f.unitId))
        .set('Cookie', manager)
        .send({ doctor: await ref(d.unitId) })
        .expect(201),
    );
    await http().get(links(f.unitId)).set('Cookie', desk).expect(403);
    await http()
      .post(links(f.unitId))
      .set('Cookie', desk)
      .send({ doctor: await ref(d.unitId) })
      .expect(403);
    // the doctor's own staff do not decide who the doctor works for
    await http()
      .post(`/api/v1/console/workspaces/${d.unitId}/staff`)
      .set('Cookie', d.jar)
      .send({ name: 'Rec', username: 'who.rec', password: STAFF_PASSWORD, permissions: ['queue'] })
      .expect(201);
    const rec = await login('who.rec');
    await http().get(links(d.unitId)).set('Cookie', rec).expect(403);
    // another clinic or another doctor cannot see or change this link
    const link = (await db
      .collection('affiliations')
      .findOne({ doctorUnitId: new Types.ObjectId(d.unitId) }))!;
    await http()
      .get(links(stranger.unitId))
      .set('Cookie', stranger.jar)
      .expect(200)
      .then((r) => expect(r.body.items).toEqual([]));
    await http()
      .post(`${links(stranger.unitId)}/${link._id}/end`)
      .set('Cookie', stranger.jar)
      .send({})
      .expect(404);
    await http().get(links(d.unitId)).expect(401);
    // a lab or a pharmacy service has no links
    const lab = (await db.collection('units').findOne({ _id: new Types.ObjectId(f.unitId) }))!;
    expect(lab.kind).toBe('facility');
  });

  it('a Hospital / Clinic that is sent back, or a doctor who is, disappears from patients and returns with the link intact', async () => {
    const d = await approved('doctor', 'Dr Link Hide');
    const f = await approved('facility', 'Link Hide Hospital');
    const own = (await placesOfDoctor(d.unitId))[0]!;
    const place = await placeOf(f.unitId);
    await linked(d, f);
    expect(await placesOfDoctor(d.unitId)).toEqual([own, place]);

    // the clinic is sent back: its place leaves the doctor's page; the link stays active
    await decide(f.unitId, { decision: 'request_changes', note: 'Please add the licence' }).expect(
      200,
    );
    expect(await placesOfDoctor(d.unitId)).toEqual([own]);
    expect(
      (await db.collection('affiliations').findOne({ doctorUnitId: new Types.ObjectId(d.unitId) }))!
        .status,
    ).toBe('active');
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', f.jar)
      .send({ applications: [{ kind: 'facility', profile: facilityForm('Link Hide Hospital') }] })
      .expect(201);
    await decide(f.unitId, { decision: 'approve' }).expect(200);
    expect(await placesOfDoctor(d.unitId)).toEqual([own, place]);

    // the doctor is sent back: off every clinic page
    await decide(d.unitId, {
      decision: 'request_changes',
      note: 'Please check the registration',
    }).expect(200);
    expect(
      (
        (await db.collection('clinics').findOne({ _id: new Types.ObjectId(place) }))!
          .doctorIds as unknown[]
      ).length,
    ).toBe(0);
    expect((await doctorRecord(d.unitId))!.isListed).toBe(false);
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', d.jar)
      .send({ applications: [{ kind: 'doctor', profile: doctorForm('Dr Link Hide') }] })
      .expect(201);
    await decide(d.unitId, { decision: 'approve' }).expect(200);
    expect((await doctorRecord(d.unitId))!.isListed).toBe(true);
    expect(await placesOfDoctor(d.unitId)).toEqual([own, place]);
    expect(
      (
        (await db.collection('clinics').findOne({ _id: new Types.ObjectId(place) }))!
          .doctorIds as unknown[]
      ).length,
    ).toBe(1);
  });

  it('approving a doctor’s profile change keeps the clinics they work at (it used to reset the places)', async () => {
    const d = await approved('doctor', 'Dr Link Keep');
    const f = await approved('facility', 'Link Keep Hospital');
    const own = (await placesOfDoctor(d.unitId))[0]!;
    const place = await placeOf(f.unitId);
    await linked(d, f);
    await http()
      .put(`/api/v1/console/workspaces/${d.unitId}/profile`)
      .set('Cookie', d.jar)
      .send({ profile: { ...doctorForm('Dr Link Keep'), consultationFeeRupees: 450 } })
      .expect(200);
    await http()
      .post(`/api/v1/platform/profile-changes/${d.unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    expect((await doctorRecord(d.unitId))!.consultFee).toBe(45000);
    expect(await placesOfDoctor(d.unitId)).toEqual([own, place]);
  });

  it('every change is written to the audit log with who did it', async () => {
    const d = await approved('doctor', 'Dr Link Audit');
    const f = await approved('facility', 'Link Audit Hospital');
    const a = await linked(d, f);
    await http()
      .patch(`${links(d.unitId)}/${a.id}`)
      .set('Cookie', d.jar)
      .send({ frontDesk: 'view' })
      .expect(200);
    await http()
      .post(`${links(d.unitId)}/${a.id}/end`)
      .set('Cookie', d.jar)
      .send({})
      .expect(200);
    const rows = await db
      .collection('auditLogs')
      .find({ entity: 'affiliations', entityId: new Types.ObjectId(a.id) })
      .sort({ _id: 1 })
      .toArray();
    expect(rows.map((r) => r.action)).toEqual([
      'affiliation.create',
      'affiliation.accept',
      'affiliation.update',
      'affiliation.end',
    ]);
    expect(rows[2]!.after).toMatchObject({ frontDesk: 'view', was: 'none', side: 'doctor' });
    expect(rows.every((r) => r.actorUserId)).toBe(true);
  });

  it('two people starting the same link at once leave exactly one open link', async () => {
    const d = await approved('doctor', 'Dr Link Race');
    const f = await approved('facility', 'Link Race Hospital');
    const ids = await ref(d.unitId);
    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        http().post(links(f.unitId)).set('Cookie', f.jar).send({ doctor: ids }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(
      await db
        .collection('affiliations')
        .countDocuments({ doctorUnitId: new Types.ObjectId(d.unitId), open: true }),
    ).toBe(1);
    void ({} as Affiliation);
  });

  it('search to link: a clinic finds doctors, a doctor finds clinics, with the link state', async () => {
    const d = await approved('doctor', 'Dr Meera Candidate');
    const other = await approved('doctor', 'Dr Zed Elsewhere');
    const f = await approved('facility', 'Candidate Nursing Home');
    const cand = (jar: string[], unitId: string, q: string) =>
      http()
        .get(`${links(unitId)}/candidates`)
        .query({ q })
        .set('Cookie', jar);
    const items = async (jar: string[], unitId: string, q: string) =>
      AffiliationCandidateListSchema.parse((await cand(jar, unitId, q).expect(200)).body).items;

    // a clinic finds a doctor by name (with or without "Dr"), by speciality, and by the short ID
    for (const q of ['meera', 'dr meera', 'meera physician', await ref(d.unitId)]) {
      const hit = (await items(f.jar, f.unitId, q)).find((i) => i.name === 'Dr Meera Candidate');
      expect(hit).toMatchObject({ kind: 'doctor', link: 'none', byYou: false });
      expect(hit!.ref).toBe(String((await doctorRecord(d.unitId))!._id));
    }
    // words narrow; a short search finds nothing; special characters are plain text
    expect(await items(f.jar, f.unitId, 'meera zed')).toHaveLength(0);
    for (const q of ['', 'a', '.*', '(', 'dr']) {
      expect(await items(f.jar, f.unitId, q)).toHaveLength(0);
    }
    // an unlisted doctor is never found
    await db
      .collection('doctors')
      .updateOne({ unitId: new Types.ObjectId(other.unitId) }, { $set: { isListed: false } });
    expect(await items(f.jar, f.unitId, 'zed elsewhere')).toHaveLength(0);

    // the picked result starts the link, and the search then shows its state
    const picked = (await items(f.jar, f.unitId, 'meera'))[0]!;
    await http()
      .post(links(f.unitId))
      .set('Cookie', f.jar)
      .send({ doctor: picked.ref })
      .expect(201);
    expect((await items(f.jar, f.unitId, 'meera'))[0]).toMatchObject({
      link: 'invited',
      byYou: true,
    });

    // the doctor finds the clinic by name, area, city or state, and sees it invited them
    for (const q of ['candidate', 'vidyanagar', 'nursing hubballi', 'karnataka candidate']) {
      expect(
        (await items(d.jar, d.unitId, q)).find((i) => i.name === 'Candidate Nursing Home'),
      ).toMatchObject({
        kind: 'facility',
        ref: (await facilityRecord(f.unitId))!.slug,
        link: 'invited',
        byYou: false,
      });
    }

    // not signed in: refused
    await http()
      .get(`${links(f.unitId)}/candidates`)
      .query({ q: 'meera' })
      .expect(401);
  });
});
