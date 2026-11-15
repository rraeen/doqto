import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MyReview } from '@doqto/shared';
import { renderWithProviders } from '@/test/render';
import { ReviewStatus } from './review-status';

const base: MyReview = {
  id: 'a'.repeat(24),
  appointmentId: 'b'.repeat(24),
  doctorId: 'c'.repeat(24),
  ratings: { waitTime: 4, explanation: 5, behaviour: 4, facilities: 3, valueForMoney: 4 },
  wouldRecommend: 'yes',
  reason: 'checkup',
  text: null,
  waitedMinutes: null,
  state: 'held_for_review',
  submittedAt: '2026-11-15T04:30:00.000Z',
  editedAt: null,
  canEditUntil: null,
  rejection: null,
  reply: null,
};

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe('ReviewStatus', () => {
  it('tells the patient the review is being checked and is not public yet', () => {
    renderWithProviders(<ReviewStatus review={base} />);
    expect(screen.getByText(/Being checked/)).toBeTruthy();
    expect(screen.getByText(/once the Doqto team approves it/)).toBeTruthy();
  });

  it('says not published and gives the reason when an admin rejected it', () => {
    renderWithProviders(
      <ReviewStatus
        review={{
          ...base,
          state: 'hidden',
          rejection: { reason: 'abusive', note: 'Insults the staff.' },
        }}
      />,
    );
    expect(screen.getByText('Not published')).toBeTruthy();
    expect(screen.getByText(/abusive or threatening language/i)).toBeTruthy();
    expect(screen.getByText(/Insults the staff\./)).toBeTruthy();
  });

  it('shows nothing extra for a published review without a reply', () => {
    const { container } = renderWithProviders(
      <ReviewStatus review={{ ...base, state: 'published' }} />,
    );
    expect(container.textContent).toBe('');
  });

  it("shows the doctor's reply", () => {
    renderWithProviders(
      <ReviewStatus
        review={{
          ...base,
          state: 'published',
          reply: {
            text: 'Thank you for the feedback.',
            at: '2026-11-16T04:30:00.000Z',
            canEditUntil: null,
          },
        }}
      />,
    );
    expect(screen.getByText('Reply from the doctor')).toBeTruthy();
    expect(screen.getByText('Thank you for the feedback.')).toBeTruthy();
  });
});
