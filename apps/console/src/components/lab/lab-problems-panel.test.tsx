import type { LabProblem } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LabProblemsPanel } from './lab-problems-panel';

vi.mock('@/i18n/provider', () => ({ useT: () => (key: string) => key }));
const getLabProblems = vi.hoisted(() => vi.fn());
vi.mock('@/lib/lab-problems-api', () => ({
  getLabProblems,
  labProblemsKey: (id: string) => ['console', 'lab', 'problems', id] as const,
}));

const unitId = 'b'.repeat(24);
const wrap = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LabProblemsPanel unitId={unitId} />
    </QueryClientProvider>,
  );
const problem: LabProblem = {
  id: 'a'.repeat(24),
  bookingId: 'c'.repeat(24),
  bookingCode: 'K7Q2MX',
  unitId,
  labName: 'North Lab',
  kind: 'wrong_report',
  status: 'resolved',
  openedAt: '2026-12-01T05:00:00.000Z',
  resolutionNote: 'Send a corrected report',
  resolvedAt: '2026-12-02T05:00:00.000Z',
};

afterEach(cleanup);

describe('problems the lab sees (LB-22)', () => {
  it('shows each report with its outcome and the note from Doqto', async () => {
    getLabProblems.mockResolvedValue({ items: [problem] });
    wrap();
    expect(await screen.findByText('Send a corrected report')).toBeTruthy();
    expect(screen.getByText('lab.problems.kind.wrong_report')).toBeTruthy();
    expect(screen.getByText('lab.problems.status.resolved')).toBeTruthy();
    expect(getLabProblems).toHaveBeenCalledWith(unitId);
  });

  it('shows nothing when there are no reports', async () => {
    getLabProblems.mockResolvedValue({ items: [] });
    const { container } = wrap();
    await vi.waitFor(() => expect(getLabProblems).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
