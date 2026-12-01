import {
  ApiErrorSchema,
  ApplicationListSchema,
  DoctorReviewsConsoleSchema,
  DoctorReviewsPageSchema,
  MyReviewResponseSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import request from 'supertest';
import { Review } from '../src/reviews/review.schema';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const API = '/api/v1';
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const HOUR = 3_600_000;
const code = (body: unknown) => ApiErrorSchema.parse(body).error.code;
const ratings = { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 };
let seq = 0;
const nextIp = () => `10.50.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
const clinic = {
  displayName: 'Dr Reply Doctor',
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
};

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

describe("the doctor's reply to an approved review, from the console", () => {
  let app: INestApplication;
  let db: Connection;
  let reviews: Model<Review>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    reviews = app.get(getModelToken(Review.name));
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const post = (path: string, body: object) =>
    http().post(`${API}/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function provider(name: string) {
    const identifier = `rep${++seq}@example.com`;
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    const res = await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    return { identifier, jar: cookieJar(res) };
  }

  /** An approved doctor: a provider applies, the team approves, the doctor profile exists. */
  async function approvedDoctor(name: string) {
    const admin = await provider('Admin Person');
    await db
      .collection('accounts')
      .updateOne({ email: admin.identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    const adminJar = cookieJar(
      await post('console/auth/login', { identifier: admin.identifier, password: PASSWORD }).expect(
        200,
      ),
    );
    const owner = await provider(name);
    await http()
      .post(`${API}/console/applications`)
      .set('Cookie', owner.jar)
      .send({ applications: [{ kind: 'doctor', profile: { ...clinic, displayName: name } }] })
      .expect(201);
    const list = ApplicationListSchema.parse(
      (
        await http()
          .get(`${API}/platform/applications?kind=doctor`)
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    const unitId = list.items.find((i) => i.applicant.email === owner.identifier)!.id;
    await http()
      .post(`${API}/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    const doctor = (await db
      .collection('doctors')
      .findOne({ unitId: new Types.ObjectId(unitId) }))!;
    return { jar: owner.jar, unitId, doctorId: doctor._id as Types.ObjectId };
  }

  async function reviewFor(doctorId: Types.ObjectId, s: Session, state = 'published') {
    return reviews.create({
      doctorId,
      appointmentId: new Types.ObjectId(),
      patientUserId: new Types.ObjectId(s.user.id),
      ratings,
      wouldRecommend: 'yes',
      visitReason: 'checkup',
      text: 'The doctor explained everything clearly and the wait was short.',
      state,
      visitMonth: '2026-11',
      submittedAt: new Date(),
      ...(state === 'published' ? { publishAt: new Date() } : {}),
      fraud: { score: 0, signals: [], scoredAt: new Date() },
    });
  }

  const url = (unitId: string, reviewId?: string) =>
    `${API}/console/workspaces/${unitId}/reviews${reviewId ? `/${reviewId}/reply` : ''}`;

  it('lists approved reviews and only a count of those still waiting', async () => {
    const d = await approvedDoctor('Dr List Doctor');
    const s = await login(app);
    const shown = await reviewFor(d.doctorId, s);
    const hidden = await reviewFor(d.doctorId, s, 'held_for_review');
    await reviewFor(new Types.ObjectId(), s); // another doctor's review

    // The console asks for a page size, sent as a query string.
    const res = await http()
      .get(url(d.unitId))
      .query({ limit: 50 })
      .set('Cookie', d.jar)
      .expect(200);
    const list = DoctorReviewsConsoleSchema.parse(res.body);
    expect(list.pendingCount).toBe(1);
    expect(list.items.map((i) => i.id)).toEqual([shown.id]);
    expect(JSON.stringify(res.body)).not.toContain(hidden.id);
  });

  it('posts one reply, shown publicly and to the patient, and notifies the patient once', async () => {
    const d = await approvedDoctor('Dr Reply One');
    const s = await login(app);
    const r = await reviewFor(d.doctorId, s);
    await db.collection('doctors').updateOne({ _id: d.doctorId }, { $set: { isListed: true } });

    const done = await http()
      .put(url(d.unitId, r.id))
      .set('Cookie', d.jar)
      .send({ text: 'Thank you for the feedback.' })
      .expect(200);
    expect(done.body.reply).toMatchObject({ text: 'Thank you for the feedback.' });

    const pub = DoctorReviewsPageSchema.parse(
      (await http().get(`${API}/doctors/${d.doctorId.toHexString()}/reviews`).expect(200)).body,
    );
    expect(pub.items[0]!.reply?.text).toBe('Thank you for the feedback.');
    const mine = MyReviewResponseSchema.parse(
      (
        await http()
          .get(`${API}/reviews/mine/${r.appointmentId}`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(mine.review.reply?.text).toBe('Thank you for the feedback.');
    expect(mine.review.reply?.canEditUntil).not.toBeNull();
    // Replying never touches visibility or weight.
    const stored = await reviews.findById(r.id).lean();
    expect(stored).toMatchObject({ state: 'published', countsInSummary: false });

    expect(
      await db.collection('notifications').countDocuments({ dedupeKey: `review-reply:${r.id}` }),
    ).toBe(1);
    // An edit inside 48 hours changes the text and does not notify again.
    await http()
      .put(url(d.unitId, r.id))
      .set('Cookie', d.jar)
      .send({ text: 'Glad it helped, thank you.' })
      .expect(200);
    expect((await reviews.findById(r.id).lean())!.reply!.text).toBe('Glad it helped, thank you.');
    expect(
      await db.collection('notifications').countDocuments({ dedupeKey: `review-reply:${r.id}` }),
    ).toBe(1);
  });

  it('refuses an edit after 48 hours', async () => {
    const d = await approvedDoctor('Dr Late Doctor');
    const s = await login(app);
    const r = await reviewFor(d.doctorId, s);
    await http()
      .put(url(d.unitId, r.id))
      .set('Cookie', d.jar)
      .send({ text: 'Thanks for coming.' })
      .expect(200);
    await reviews.updateOne(
      { _id: r._id },
      { $set: { 'reply.editableUntil': new Date(Date.now() - HOUR) } },
    );
    const late = await http()
      .put(url(d.unitId, r.id))
      .set('Cookie', d.jar)
      .send({ text: 'Changed my mind.' })
      .expect(409);
    expect(code(late.body)).toBe('CONFLICT');
    expect((await reviews.findById(r.id).lean())!.reply!.text).toBe('Thanks for coming.');
  });

  it('refuses a review that is not approved, or that belongs to another doctor', async () => {
    const d = await approvedDoctor('Dr Own Doctor');
    const other = await approvedDoctor('Dr Other Doctor');
    const s = await login(app);
    const waiting = await reviewFor(d.doctorId, s, 'held_for_review');
    const theirs = await reviewFor(other.doctorId, s);
    const text = { text: 'Thank you.' };
    await http().put(url(d.unitId, waiting.id)).set('Cookie', d.jar).send(text).expect(409);
    await http().put(url(d.unitId, theirs.id)).set('Cookie', d.jar).send(text).expect(404);
    await http().put(url(other.unitId, theirs.id)).set('Cookie', d.jar).send(text).expect(404);
    await http().put(url(d.unitId, 'not-an-id')).set('Cookie', d.jar).send(text).expect(404);
    expect((await reviews.findById(theirs.id).lean())!.reply).toBeUndefined();
  });

  it("refuses a phone number or the reviewer's name in a reply", async () => {
    const d = await approvedDoctor('Dr Careful Doctor');
    const s = await login(app);
    await http()
      .patch(`${API}/me`)
      .set('Authorization', s.auth)
      .send({ name: 'Meena Kumari' })
      .expect(200);
    const r = await reviewFor(d.doctorId, s);
    for (const text of ['Call me on 98765 43210', 'Thank you Meena for coming']) {
      const res = await http()
        .put(url(d.unitId, r.id))
        .set('Cookie', d.jar)
        .send({ text })
        .expect(422);
      expect(code(res.body)).toBe('VALIDATION_FAILED');
    }
    await http().put(url(d.unitId, r.id)).set('Cookie', d.jar).send({ text: '' }).expect(400);
    expect((await reviews.findById(r.id).lean())!.reply).toBeUndefined();
  });

  it('only the owner of that service, signed in, can reply', async () => {
    const d = await approvedDoctor('Dr Owner Doctor');
    const stranger = await provider('Someone Else');
    const s = await login(app);
    const r = await reviewFor(d.doctorId, s);
    const body = { text: 'Thank you.' };
    await http().put(url(d.unitId, r.id)).set('Cookie', stranger.jar).send(body).expect(404);
    await http().put(url(d.unitId, r.id)).send(body).expect(401);
    await http().put(url(d.unitId, r.id)).set('Authorization', s.auth).send(body).expect(401);
    await http().get(url(d.unitId)).set('Cookie', stranger.jar).expect(404);
  });
});
