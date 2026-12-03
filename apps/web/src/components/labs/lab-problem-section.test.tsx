import {
  ENDPOINTS,
  LabBookingProblemsSchema,
  type LabBookingProblems,
  type LabProblem,
} from '@doqto/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { apiError, ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabProblemSection } from './lab-problem-section';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast }));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const id = (n: number) => String(n).padStart(24, '0');
const BID = id(500);
const path = url(ENDPOINTS.myLabBookingProblems(BID));
const problem = (over: Partial<LabProblem> = {}): LabProblem => ({
  id: id(1),
  bookingId: BID,
  bookingCode: 'K7Q2MX',
  unitId: id(2),
  labName: 'City Lab',
  kind: 'wrong_report',
  status: 'open',
  openedAt: '2026-12-02T05:00:00.000Z',
  resolutionNote: null,
  resolvedAt: null,
  ...over,
});
const until = '2026-12-09T05:00:00.000Z';
const serve = (data: LabBookingProblems) =>
  server.use(http.get(path, () => ok(LabBookingProblemsSchema, data)));
const show = () => renderWithProviders(<LabProblemSection id={BID} />);

describe('reporting a problem with a lab booking', () => {
  it('sends the chosen fixed reason, with no free text', async () => {
    serve({ items: [], reportUntil: until });
    const sent: unknown[] = [];
    server.use(
      http.post(path, async ({ request }) => {
        sent.push(await request.json());
        return ok(LabBookingProblemsSchema, {
          items: [problem({ kind: 'late_sample' })],
          reportUntil: until,
        });
      }),
    );
    show();
    fireEvent.click(await screen.findByLabelText('The sample was collected late'));
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Reported. Doqto support will look into it.'),
    );
    expect(sent).toEqual([{ kind: 'late_sample' }]);
    // That reason is open now, so it is no longer offered.
    await waitFor(() =>
      expect(screen.queryByLabelText('The sample was collected late')).toBeNull(),
    );
  });

  it('shows how a report ended', async () => {
    serve({
      items: [problem({ status: 'resolved', resolutionNote: 'The lab sent a new report.' })],
      reportUntil: null,
    });
    show();
    expect(await screen.findByText('The lab sent a new report.')).toBeTruthy();
    expect(screen.getByText('Resolved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
  });

  it('says when the time to report is over', async () => {
    serve({ items: [], reportUntil: null });
    show();
    expect(
      await screen.findByText('Problems can be reported for 7 days after a booking ends.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
  });

  it('says when the report could not be sent', async () => {
    serve({ items: [], reportUntil: until });
    server.use(http.post(path, () => apiError(409, 'CONFLICT', 'dup')));
    show();
    fireEvent.click(await screen.findByLabelText('The service was poor'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('That could not be reported. Please try again.'),
    );
  });
});
