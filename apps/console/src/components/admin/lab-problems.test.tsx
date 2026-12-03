import type { LabProblem } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LabProblemsAdminClient } from '@/lib/api/admin-lab-problems';
import { LabProblemDetail, LabProblemQueue } from './lab-problems';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const ID = 'a'.repeat(24);
const BOOKING = 'c'.repeat(24);
const problem: LabProblem = {
  id: ID,
  bookingId: BOOKING,
  bookingCode: 'K7Q2MX',
  unitId: 'b'.repeat(24),
  labName: 'North Lab',
  kind: 'late_sample',
  status: 'open',
  openedAt: '2026-12-01T05:00:00.000Z',
  resolutionNote: null,
  resolvedAt: null,
};
function fake(over: Partial<LabProblem> = {}) {
  const row = { ...problem, ...over };
  return {
    list: vi.fn(async () => ({ items: [row], nextCursor: null, total: 1 })),
    get: vi.fn(async () => row),
    resolve: vi.fn(async () => ({ ...row, status: 'resolved' as const })),
  } satisfies LabProblemsAdminClient;
}

afterEach(cleanup);

describe('lab problem queue (LB-22)', () => {
  it('lists open reports first, linking to the report and the booking', async () => {
    const client = fake();
    wrap(<LabProblemQueue client={client} />);
    const link = await screen.findByRole('link', { name: 'K7Q2MX' });
    expect(link.getAttribute('href')).toBe(`/admin/lab-problems/${ID}`);
    expect(client.list).toHaveBeenCalledWith({ status: 'open', cursor: null });
    fireEvent.click(screen.getByRole('tab', { name: 'labProblems.tab.all' }));
    await waitFor(() =>
      expect(client.list).toHaveBeenCalledWith({ status: undefined, cursor: null }),
    );
  });

  it('closes a report only with a note', async () => {
    const client = fake();
    wrap(<LabProblemDetail id={ID} client={client} />);
    const booking = await screen.findByRole('link', { name: 'labProblems.openBooking' });
    expect(booking.getAttribute('href')).toBe(`/admin/lab-bookings/${BOOKING}`);
    fireEvent.click(screen.getByRole('button', { name: 'labProblems.confirm' }));
    expect(await screen.findByText('labProblems.noteShort')).toBeTruthy();
    expect(client.resolve).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('labProblems.note'), {
      target: { value: ' Spoke to the lab ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'labProblems.confirm' }));
    await waitFor(() =>
      expect(client.resolve).toHaveBeenCalledWith(ID, {
        outcome: 'resolved',
        note: 'Spoke to the lab',
      }),
    );
    expect(await screen.findByText('labProblems.done')).toBeTruthy();
  });

  it('shows the decision of a closed report, with nothing to submit', async () => {
    wrap(
      <LabProblemDetail
        id={ID}
        client={fake({
          status: 'rejected',
          resolutionNote: 'On time',
          resolvedAt: '2026-12-02T05:00:00.000Z',
        })}
      />,
    );
    expect(await screen.findByText('On time')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'labProblems.confirm' })).toBeNull();
  });
});
