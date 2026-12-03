import type { AdminLabFeeDetail } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LabFeePanel } from '../lab/lab-fee-panel';
import { LabFees } from './lab-fees';

const unitId = 'b'.repeat(24);
const statement = {
  fee: { amountPaise: 500_000, startMonth: '2026-11' },
  currentMonth: '2026-12',
  overdueMonths: 1,
  overduePaise: 500_000,
  months: [
    { month: '2026-12', amountPaise: 500_000, status: 'due' as const, overdue: false, reference: null, paidAt: null },
    { month: '2026-11', amountPaise: 500_000, status: 'due' as const, overdue: true, reference: null, paidAt: null },
  ],
};
const detail: AdminLabFeeDetail = { unitId, name: 'City Lab', city: 'Lucknow', ...statement };

const api = vi.hoisted(() => ({
  listLabFees: vi.fn(),
  getLabFee: vi.fn(),
  setLabFee: vi.fn(),
  payLabFee: vi.fn(),
  getOwnLabFee: vi.fn(),
  adminLabFeesKey: ['admin', 'lab-fees'],
  ownLabFeeKey: (id: string) => ['console', 'lab', 'fee', id],
}));
vi.mock('@/lib/lab-fees-api', () => api);
const echo = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;
vi.mock('@/i18n/admin', () => ({ useT: () => echo }));
vi.mock('@/i18n/provider', () => ({ useT: () => echo, useI18n: () => ({ t: echo, locale: 'en' }) }));
vi.mock('../lab/lab-shared', () => ({
  useLabUnit: () => ({ unitId, unit: { role: 'owner' }, loading: false }),
  rupees: (paise: number) => `Rs ${paise / 100}`,
}));

const wrap = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );

describe('lab partner fee screens (LB-33)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listLabFees.mockResolvedValue({
      currentMonth: '2026-12',
      items: [{ unitId, name: 'City Lab', city: 'Lucknow', fee: statement.fee, overdueMonths: 1, overduePaise: 500_000 }],
    });
    api.getLabFee.mockResolvedValue(detail);
    api.setLabFee.mockResolvedValue(detail);
    api.payLabFee.mockResolvedValue(detail);
    api.getOwnLabFee.mockResolvedValue(statement);
  });
  afterEach(cleanup);

  it('shows the admin which lab is overdue, sets a fee in paise and marks a month paid', async () => {
    wrap(<LabFees />);
    expect(await screen.findByText('City Lab')).toBeTruthy();
    expect(screen.getByText(/labFees\.overdue /)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'labFees.open' }));
    fireEvent.change(await screen.findByLabelText('labFees.amount'), { target: { value: '7500' } });
    fireEvent.click(screen.getByRole('button', { name: 'labFees.save' }));
    await waitFor(() =>
      expect(api.setLabFee).toHaveBeenCalledWith(unitId, { amountPaise: 750_000, startMonth: '2026-11' }),
    );
    fireEvent.change(screen.getByLabelText('labFees.referenceFor {"month":"2026-11"}'), {
      target: { value: 'UTR 1234' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'labFees.markPaid {"month":"2026-11"}' }));
    await waitFor(() => expect(api.payLabFee).toHaveBeenCalledWith(unitId, '2026-11', 'UTR 1234'));
  });

  it('shows the lab owner their own months', async () => {
    wrap(<LabFeePanel />);
    expect(await screen.findByText(/lab\.fee\.overdue /)).toBeTruthy();
    expect(screen.getByText('2026-11')).toBeTruthy();
    expect(screen.getByText('lab.fee.statusOverdue')).toBeTruthy();
    expect(api.getOwnLabFee).toHaveBeenCalledWith(unitId);
  });
});
