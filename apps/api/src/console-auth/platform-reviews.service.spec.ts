import { Types } from 'mongoose';
import { PlatformReviewsService } from './platform-reviews.service';

const admin = { id: new Types.ObjectId().toHexString(), name: 'Moderator', roles: ['moderator'] };
const reviewId = new Types.ObjectId();
const doctorId = new Types.ObjectId();
const patientId = new Types.ObjectId();

function review() {
  return {
    _id: reviewId,
    id: reviewId.toHexString(),
    doctorId,
    patientUserId: patientId,
    ratings: { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 },
    wouldRecommend: 'yes',
    visitReason: 'checkup',
    text: 'The doctor explained everything clearly.',
    state: 'held_for_review',
    fraud: { score: 55, signals: ['new_account'] },
    reports: [] as unknown[],
    submittedAt: new Date('2026-11-15T04:30:00.000Z'),
  };
}

function setup() {
  const row = review();
  const audits: Array<Record<string, unknown>> = [];
  const reviews = {
    findOneAndUpdate: () => ({
      exec: async () => {
        row.state = 'published';
        return row;
      },
    }),
    exists: () => ({ exec: async () => true }),
  };
  const named = { find: () => ({ lean: () => ({ exec: async () => [] }) }) };
  const service = new PlatformReviewsService(
    reviews as never,
    named as never,
    named as never,
    { refreshDoctor: async () => undefined } as never,
    { record: async (entry: Record<string, unknown>) => void audits.push(entry) } as never,
  );
  return { service, row, audits };
}

describe('PlatformReviewsService (MD-01)', () => {
  it('refuses a rejection reason outside the fixed list (MD-01)', async () => {
    const { service, row } = setup();
    await expect(
      service.reject(admin, reviewId.toHexString(), { reason: 'rude' as 'spam' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(row.state).toBe('held_for_review');
  });

  it('writes an audit row when a review is approved (MD-01)', async () => {
    const { service, audits } = setup();
    await service.approve(admin, reviewId.toHexString());
    expect(audits).toEqual([
      expect.objectContaining({
        actorUserId: admin.id,
        action: 'review.approve',
        entity: 'review',
        after: expect.objectContaining({ state: 'published' }),
      }),
    ]);
  });
});
