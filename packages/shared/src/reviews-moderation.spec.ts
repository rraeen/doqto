import {
  AdminReviewListSchema,
  DoctorReviewsConsoleSchema,
  MyReviewSchema,
  RejectReviewRequestSchema,
  ReplyToReviewRequestSchema,
  REPLY_MAX,
} from './index';

const id = 'a'.repeat(24);
const at = '2026-11-15T04:30:00.000Z';
const ratings = { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 };
const mine = {
  id,
  appointmentId: id,
  doctorId: id,
  ratings,
  wouldRecommend: 'yes',
  reason: 'checkup',
  text: null,
  waitedMinutes: null,
  state: 'held_for_review',
  submittedAt: at,
  editedAt: null,
  canEditUntil: null,
  rejection: null,
  reply: null,
};

describe('review moderation and reply contract', () => {
  it('rejecting needs a listed reason and a short note', () => {
    expect(RejectReviewRequestSchema.safeParse({ reason: 'abusive' }).success).toBe(true);
    expect(RejectReviewRequestSchema.safeParse({ reason: 'rude' }).success).toBe(false);
    expect(
      RejectReviewRequestSchema.safeParse({ reason: 'spam', note: 'x'.repeat(501) }).success,
    ).toBe(false);
    expect(RejectReviewRequestSchema.safeParse({ reason: 'spam', extra: 1 }).success).toBe(false);
  });

  it('a reply is trimmed, not empty and at most 1000 characters', () => {
    expect(ReplyToReviewRequestSchema.safeParse({ text: '' }).success).toBe(false);
    expect(ReplyToReviewRequestSchema.safeParse({ text: ' ' }).success).toBe(false);
    expect(ReplyToReviewRequestSchema.safeParse({ text: 'x'.repeat(REPLY_MAX + 1) }).success).toBe(
      false,
    );
    expect(ReplyToReviewRequestSchema.parse({ text: '  Thank you  ' }).text).toBe('Thank you');
    expect(ReplyToReviewRequestSchema.safeParse({ text: 'x'.repeat(REPLY_MAX) }).success).toBe(
      true,
    );
  });

  it("the patient's own review carries the rejection and the reply", () => {
    expect(MyReviewSchema.safeParse(mine).success).toBe(true);
    const rejected = { ...mine, state: 'hidden', rejection: { reason: 'abusive', note: null } };
    expect(MyReviewSchema.safeParse(rejected).success).toBe(true);
    const replied = { ...mine, reply: { text: 'Thanks', at, canEditUntil: at } };
    expect(MyReviewSchema.safeParse(replied).success).toBe(true);
  });

  it('the admin queue item shows the risk hint', () => {
    const item = {
      id,
      doctor: { id, name: 'Dr A', slug: 'dr-a' },
      reviewerName: 'Asha D.',
      ratings,
      wouldRecommend: 'yes',
      reason: 'checkup',
      text: null,
      state: 'held_for_review',
      fraudScore: 25,
      fraudSignals: ['new_account'],
      reportCount: 0,
      submittedAt: at,
    };
    expect(AdminReviewListSchema.safeParse({ items: [item], nextCursor: null }).success).toBe(true);
  });

  it('the doctor list is the public shape plus the count waiting', () => {
    expect(
      DoctorReviewsConsoleSchema.safeParse({ pendingCount: 2, items: [], nextCursor: null })
        .success,
    ).toBe(true);
    expect(DoctorReviewsConsoleSchema.safeParse({ items: [], nextCursor: null }).success).toBe(
      false,
    );
  });
});
