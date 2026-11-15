import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewsQueue } from './reviews-queue';

const id = 'a'.repeat(24);
const item = {
  id,
  doctor: { id, name: 'Dr Asha Rao', slug: 'dr-asha-rao' },
  reviewerName: 'Meena K.',
  ratings: { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 },
  wouldRecommend: 'yes',
  reason: 'checkup',
  text: 'The doctor explained everything clearly.',
  state: 'held_for_review',
  fraudScore: 55,
  fraudSignals: ['new_account'],
  reportCount: 0,
  submittedAt: '2026-11-15T04:30:00.000Z',
};

const listReviews = vi.fn();
const approveReview = vi.fn();
const rejectReview = vi.fn();

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/lib/admin-api', () => ({
  reviewsKey: (s: string) => ['admin', 'reviews', s],
  listReviews: (...a: unknown[]) => listReviews(...a),
  approveReview: (...a: unknown[]) => approveReview(...a),
  rejectReview: (...a: unknown[]) => rejectReview(...a),
  authErrorKey: () => 'authError.generic',
}));

function renderQueue() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReviewsQueue />
    </QueryClientProvider>,
  );
}

describe('admin reviews queue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listReviews.mockResolvedValue({ items: [item], nextCursor: null });
    approveReview.mockResolvedValue({ ...item, state: 'published' });
    rejectReview.mockResolvedValue({ ...item, state: 'hidden' });
  });

  it('shows what the patient wrote with the risk score as a hint', async () => {
    renderQueue();
    expect(await screen.findByText('The doctor explained everything clearly.')).toBeTruthy();
    expect(screen.getByText(/Dr Asha Rao/)).toBeTruthy();
    expect(screen.getByText(/reviews\.risk \{"score":55\}/)).toBeTruthy();
    expect(listReviews).toHaveBeenCalledWith('held_for_review');
  });

  it('approves a review', async () => {
    renderQueue();
    fireEvent.click(await screen.findByRole('button', { name: 'reviews.approve' }));
    await waitFor(() => expect(approveReview).toHaveBeenCalledWith(id));
  });

  it('rejects a review with the chosen reason', async () => {
    renderQueue();
    fireEvent.click(await screen.findByRole('button', { name: 'reviews.reject' }));
    fireEvent.change(screen.getByLabelText('reviews.reasonLabel'), {
      target: { value: 'abusive' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'reviews.confirmReject' }));
    await waitFor(() => expect(rejectReview).toHaveBeenCalledWith(id, { reason: 'abusive' }));
  });

  it('says so when nothing is waiting', async () => {
    listReviews.mockResolvedValue({ items: [], nextCursor: null });
    renderQueue();
    expect(await screen.findByText('reviews.empty')).toBeTruthy();
  });

  it('switches to the reported tab', async () => {
    renderQueue();
    fireEvent.click(await screen.findByRole('tab', { name: 'reviews.tabReported' }));
    await waitFor(() => expect(listReviews).toHaveBeenCalledWith('reported'));
  });
});
