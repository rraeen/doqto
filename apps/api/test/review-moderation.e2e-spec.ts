import {
  AdminReviewListSchema,
  ApiErrorSchema,
  DoctorReviewsPageSchema,
  MyReviewResponseSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import request from 'supertest';
import { Clinic } from '../src/clinics/clinic.schema';
import { Doctor } from '../src/doctors/doctor.schema';
import { Review } from '../src/reviews/review.schema';
import { SEED, seedDemo } from '../src/scripts/demo-seed';
import { ScheduleEntity } from '../src/schedules/schedule.schema';
import { User } from '../src/users/user.schema';
import { createTestApp } from './app';
import { login, type Session } from './helpers';

const API = '/api/v1';
const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
const code = (body: unknown) => ApiErrorSchema.parse(body).error.code;
const ratings = { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 };
let seq = 0;
const nextIp = () => `10.40.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

describe('review moderation: the admin approves or rejects every review', () => {
  let app: INestApplication;
  let db: Connection;
  let reviews: Model<Review>;
  let doctors: Model<Doctor>;
  let doctorId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    reviews = app.get(getModelToken(Review.name));
    doctors = app.get(getModelToken(Doctor.name));
    await seedDemo(
      {
        users: app.get(getModelToken(User.name)),
        doctors,
        clinics: app.get(getModelToken(Clinic.name)),
        schedules: app.get(getModelToken(ScheduleEntity.name)),
      },
      { mode: 'demo' },
    );
    const user = await db.collection('users').findOne({ phone: SEED.doctors[0].phone });
    doctorId = (await db.collection('doctors').findOne({ userId: user!._id }))!._id.toHexString();
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const post = (path: string, body: object) =>
    http().post(`${API}/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin: boolean) {
    const identifier = `mod${++seq}@example.com`;
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    const res = await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
      const again = await post('console/auth/login', { identifier, password: PASSWORD }).expect(
        200,
      );
      return { jar: cookieJar(again) };
    }
    return { jar: cookieJar(res) };
  }

  /** A review waiting for the admin, written straight to the database (the write route is throttled). */
  async function waiting(s: Session, fraudScore = 0, extra: Record<string, unknown> = {}) {
    return reviews.create({
      doctorId: new Types.ObjectId(doctorId),
      appointmentId: new Types.ObjectId(),
      patientUserId: new Types.ObjectId(s.user.id),
      ratings,
      wouldRecommend: 'yes',
      visitReason: 'checkup',
      text: 'The doctor explained everything clearly and the wait was short.',
      state: 'held_for_review',
      visitMonth: '2026-11',
      submittedAt: new Date(),
      fraud: {
        score: fraudScore,
        signals: fraudScore ? ['new_account'] : [],
        scoredAt: new Date(),
      },
      ...extra,
    });
  }

  const publicIds = async () =>
    DoctorReviewsPageSchema.parse(
      (await http().get(`${API}/doctors/${doctorId}/reviews`).query({ limit: 50 }).expect(200))
        .body,
    ).items.map((i) => i.id);

  it('lists waiting reviews with the highest fraud score first', async () => {
    const { jar } = await account('Admin One', true);
    const s = await login(app);
    const low = await waiting(s, 5);
    const high = await waiting(s, 55);
    const res = await http()
      .get(`${API}/platform/reviews?state=held_for_review`)
      .set('Cookie', jar)
      .expect(200);
    const list = AdminReviewListSchema.parse(res.body);
    const ids = list.items.map((i) => i.id);
    expect(ids.indexOf(high.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(high.id)).toBeLessThan(ids.indexOf(low.id));
    expect(list.items.find((i) => i.id === high.id)).toMatchObject({
      fraudScore: 55,
      fraudSignals: ['new_account'],
      state: 'held_for_review',
    });
    await http().get(`${API}/platform/reviews?state=nonsense`).set('Cookie', jar).expect(400);
  });

  it('approving publishes the review once and writes an audit record', async () => {
    const { jar } = await account('Admin Two', true);
    const s = await login(app);
    const r = await waiting(s);
    expect(await publicIds()).not.toContain(r.id);

    const done = await http()
      .post(`${API}/platform/reviews/${r.id}/approve`)
      .set('Cookie', jar)
      .expect(200);
    expect(done.body).toMatchObject({ id: r.id, state: 'published' });
    expect(await publicIds()).toContain(r.id);
    const stored = await reviews.findById(r.id).lean();
    expect(stored!.publishAt).toBeDefined();
    expect((await doctors.findById(doctorId).lean())!.ratingSummary).toBeDefined();
    const mine = MyReviewResponseSchema.parse(
      (
        await http()
          .get(`${API}/reviews/mine/${r.appointmentId}`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(mine.review.state).toBe('published');

    const again = await http()
      .post(`${API}/platform/reviews/${r.id}/approve`)
      .set('Cookie', jar)
      .expect(409);
    expect(code(again.body)).toBe('CONFLICT');
    expect(
      await db
        .collection('auditLogs')
        .countDocuments({ action: 'review.approve', entityId: r._id }),
    ).toBe(1);
  });

  it('rejecting hides it publicly but the patient sees why', async () => {
    const { jar } = await account('Admin Three', true);
    const s = await login(app);
    const r = await waiting(s);
    await http()
      .post(`${API}/platform/reviews/${r.id}/reject`)
      .set('Cookie', jar)
      .send({})
      .expect(400);
    await http()
      .post(`${API}/platform/reviews/${r.id}/reject`)
      .set('Cookie', jar)
      .send({ reason: 'rude' })
      .expect(400);
    await http()
      .post(`${API}/platform/reviews/${r.id}/reject`)
      .set('Cookie', jar)
      .send({ reason: 'abusive', note: 'Insults the staff.' })
      .expect(200);
    expect(await publicIds()).not.toContain(r.id);
    const mine = MyReviewResponseSchema.parse(
      (
        await http()
          .get(`${API}/reviews/mine/${r.appointmentId}`)
          .set('Authorization', s.auth)
          .expect(200)
      ).body,
    );
    expect(mine.review).toMatchObject({
      state: 'hidden',
      rejection: { reason: 'abusive', note: 'Insults the staff.' },
    });
    // Already decided.
    await http()
      .post(`${API}/platform/reviews/${r.id}/reject`)
      .set('Cookie', jar)
      .send({ reason: 'spam' })
      .expect(409);
    await http().post(`${API}/platform/reviews/${r.id}/approve`).set('Cookie', jar).expect(409);
  });

  it('a reported published review can be taken down by the admin', async () => {
    const { jar } = await account('Admin Four', true);
    const s = await login(app);
    const r = await waiting(s, 0, {
      state: 'published',
      publishAt: new Date(),
      reports: [{ userId: new Types.ObjectId(), reason: 'abusive', at: new Date() }],
    });
    const list = AdminReviewListSchema.parse(
      (await http().get(`${API}/platform/reviews?state=reported`).set('Cookie', jar).expect(200))
        .body,
    );
    expect(list.items.find((i) => i.id === r.id)?.reportCount).toBe(1);
    await http()
      .post(`${API}/platform/reviews/${r.id}/reject`)
      .set('Cookie', jar)
      .send({ reason: 'abusive' })
      .expect(200);
    expect(await publicIds()).not.toContain(r.id);
  });

  it('only the Doqto team: a provider gets 403, a patient or nobody gets 401', async () => {
    const provider = await account('A Doctor', false);
    const s = await login(app);
    const r = await waiting(s);
    await http().get(`${API}/platform/reviews`).set('Cookie', provider.jar).expect(403);
    await http()
      .post(`${API}/platform/reviews/${r.id}/approve`)
      .set('Cookie', provider.jar)
      .expect(403);
    await http().get(`${API}/platform/reviews`).expect(401);
    await http()
      .post(`${API}/platform/reviews/${r.id}/approve`)
      .set('Authorization', s.auth)
      .expect(401);
    expect((await reviews.findById(r.id).lean())!.state).toBe('held_for_review');
  });
});
