import { ApiError } from '@doqto/api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewsScreen } from './reviews-screen';

const id = 'a'.repeat(24);
const ratings = { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 };
const review = {
  id,
  reviewerName: 'Meena K.',
  ratings,
  wouldRecommend: 'yes',
  reason: 'checkup',
  text: 'The doctor explained everything clearly.',
  visitMonth: '2026-11',
  earlierVisit: false,
  reply: null,
  publishedAt: '2026-11-15T04:30:00.000Z',
};

const getDoctorReviews = vi.fn();
const replyToReview = vi.fn();
let unit: { unitId: string | undefined; loading: boolean } = {
  unitId: 'u'.repeat(24),
  loading: false,
};

vi.mock('@/i18n/provider', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('./schedule-editor', () => ({ useClinicUnit: () => unit }));
vi.mock('@/lib/auth', () => ({
  doctorReviewsKey: (u: string) => ['console', 'reviews', u],
  getDoctorReviews: (...a: unknown[]) => getDoctorReviews(...a),
  replyToReview: (...a: unknown[]) => replyToReview(...a),
}));

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReviewsScreen />
    </QueryClientProvider>,
  );
}

describe('the doctor reviews screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    unit = { unitId: 'u'.repeat(24), loading: false };
    getDoctorReviews.mockResolvedValue({ pendingCount: 0, items: [review], nextCursor: null });
    replyToReview.mockResolvedValue({
      ...review,
      reply: { text: 'Thank you.', at: new Date().toISOString() },
    });
  });

  it('shows approved reviews and only a count of the ones waiting', async () => {
    getDoctorReviews.mockResolvedValue({ pendingCount: 2, items: [review], nextCursor: null });
    renderScreen();
    expect(await screen.findByText('The doctor explained everything clearly.')).toBeTruthy();
    expect(screen.getByText(/reviews\.pending \{"n":2\}/)).toBeTruthy();
    // No approve, reject or hide controls here: that is the Doqto team's.
    expect(screen.queryByRole('button', { name: /approve|reject|hide/i })).toBeNull();
  });

  it('says so when there are no approved reviews', async () => {
    getDoctorReviews.mockResolvedValue({ pendingCount: 0, items: [], nextCursor: null });
    renderScreen();
    expect(await screen.findByText('reviews.empty')).toBeTruthy();
  });

  it('posts a reply', async () => {
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'reviews.reply' }));
    fireEvent.change(screen.getByLabelText('reviews.replyLabel'), {
      target: { value: '  Thank you.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'reviews.post' }));
    await waitFor(() =>
      expect(replyToReview).toHaveBeenCalledWith('u'.repeat(24), id, 'Thank you.'),
    );
  });

  it('does not send an empty reply', async () => {
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'reviews.reply' }));
    fireEvent.click(screen.getByRole('button', { name: 'reviews.post' }));
    expect(await screen.findByText('reviews.tooShort')).toBeTruthy();
    expect(replyToReview).not.toHaveBeenCalled();
  });

  it('explains a reply the server refused for a phone number or name', async () => {
    replyToReview.mockRejectedValue(new ApiError(422, 'VALIDATION_FAILED', 'no phone', {}));
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'reviews.reply' }));
    fireEvent.change(screen.getByLabelText('reviews.replyLabel'), {
      target: { value: 'Call 9876543210' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'reviews.post' }));
    expect(await screen.findByText('reviews.blocked')).toBeTruthy();
  });

  it('offers Edit for a recent reply and locks one older than 48 hours', async () => {
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const old = new Date(Date.now() - 49 * 3_600_000).toISOString();
    getDoctorReviews.mockResolvedValue({
      pendingCount: 0,
      items: [
        { ...review, id: 'b'.repeat(24), reply: { text: 'Recent reply', at: recent } },
        { ...review, id: 'c'.repeat(24), reply: { text: 'Old reply', at: old } },
      ],
      nextCursor: null,
    });
    renderScreen();
    expect(await screen.findByText('Recent reply')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'reviews.editReply' })).toHaveLength(1);
    expect(screen.getByText('reviews.locked')).toBeTruthy();
  });

  it('shows the owner-only message when the server says forbidden', async () => {
    getDoctorReviews.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'owner', {}));
    renderScreen();
    expect(await screen.findByText('reviews.ownerOnly')).toBeTruthy();
  });

  it('explains when the service is not approved yet', () => {
    unit = { unitId: undefined, loading: false };
    renderScreen();
    expect(screen.getByText('reviews.notApproved')).toBeTruthy();
  });
});
