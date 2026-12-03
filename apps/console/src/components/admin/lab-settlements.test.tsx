import type { AdminLabSettlement, LabCommission } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LabSettlementsPanel } from '../lab/lab-settlements-panel';
import { LabSettlements } from './lab-settlements';

const unitId = 'b'.repeat(24);
const statement: AdminLabSettlement = {
  id: 'c'.repeat(24),
  number: 'LS/BBBBBB/2026-11-30',
  periodFrom: '2026-11-01',
  periodTo: '2026-11-30',
  status: 'pending',
  grossPaise: 100_000,
  commissionPaise: 10_000,
  refundsPaise: 0,
  netPaise: 90_000,
  bookingCount: 1,
  generatedAt: '2026-12-01T00:00:00.000Z',
  paidAt: null,
  reference: null,
  unitId,
  labName: 'City Lab',
};
const commission: LabCommission = { unitId, percent: 0, items: [] };

const api = vi.hoisted(() => ({
  listLabPayouts: vi.fn(),
  listLabSettlements: vi.fn(),
  generateAllLabSettlements: vi.fn(),
  payLabSettlement: vi.fn(),
  getLabCommission: vi.fn(),
  setLabCommission: vi.fn(),
  labPayoutCsv: vi.fn(),
  getOwnLabSettlements: vi.fn(),
  getOwnLabSettlement: vi.fn(),
  adminLabSettlementsKey: ['admin', 'lab-settlements'],
  ownLabSettlementsKey: (id: string) => ['console', 'lab', 'settlements', id],
}));
vi.mock('@/lib/lab-settlements-api', () => api);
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

describe('lab settlement screens (LB-37)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listLabPayouts.mockResolvedValue({
      items: [
        { unitId, name: 'City Lab', city: 'Lucknow', payableNowPaise: 90_000, awaitingPaise: 0, commissionPercent: 0 },
      ],
    });
    api.listLabSettlements.mockResolvedValue({ items: [statement], nextCursor: null, total: 1 });
    api.getLabCommission.mockResolvedValue(commission);
    api.setLabCommission.mockResolvedValue({ ...commission, percent: 10 });
    api.payLabSettlement.mockResolvedValue({ ...statement, status: 'paid', reference: 'UTR 1234', lines: [] });
    api.generateAllLabSettlements.mockResolvedValue({
      periodTo: '2026-11-30',
      created: 1,
      exists: 0,
      nothing: 0,
      carriedForward: 0,
      items: [],
    });
    api.getOwnLabSettlements.mockResolvedValue({
      items: [statement],
      nextCursor: null,
      payableNowPaise: 5_000,
      awaitingPaise: 2_000,
      commissionPercent: 10,
    });
    api.getOwnLabSettlement.mockResolvedValue({
      ...statement,
      lines: [
        { bookingCode: 'ABC123', type: 'payment', amountPaise: 100_000, commissionPaise: 10_000, labPaise: 90_000, at: '2026-11-02T00:00:00.000Z' },
      ],
    });
  });
  afterEach(cleanup);

  it('lets finance set a commission with a reason, make statements and record a payout', async () => {
    wrap(<LabSettlements />);
    expect(await screen.findByText('City Lab')).toBeTruthy();
    expect(screen.getByText(/labSettlements\.payableNow /)).toBeTruthy();
    expect(await screen.findByText('LS/BBBBBB/2026-11-30')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'labSettlements.manage' }));
    fireEvent.change(await screen.findByLabelText('labSettlements.percent'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('labSettlements.reason'), { target: { value: 'Agreed rate' } });
    fireEvent.click(screen.getByRole('button', { name: 'labSettlements.save' }));
    await waitFor(() =>
      expect(api.setLabCommission).toHaveBeenCalledWith(unitId, { percent: 10, reason: 'Agreed rate' }),
    );

    fireEvent.change(screen.getByLabelText('labSettlements.periodTo'), { target: { value: '2026-11-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'labSettlements.generateAll' }));
    await waitFor(() => expect(api.generateAllLabSettlements).toHaveBeenCalledWith('2026-11-30'));

    fireEvent.change(
      screen.getByLabelText('labSettlements.referenceFor {"number":"LS/BBBBBB/2026-11-30"}'),
      { target: { value: 'UTR 1234' } },
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'labSettlements.markPaid {"number":"LS/BBBBBB/2026-11-30"}' }),
    );
    await waitFor(() => expect(api.payLabSettlement).toHaveBeenCalledWith(statement.id, 'UTR 1234'));
  });

  it('shows the lab owner their balances and statements, read only', async () => {
    wrap(<LabSettlementsPanel />);
    expect(await screen.findByText(/lab\.settlements\.payableNow /)).toBeTruthy();
    expect(screen.getByText(/lab\.settlements\.commission /)).toBeTruthy();
    expect(screen.getByText('LS/BBBBBB/2026-11-30')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'lab.settlements.show' }));
    expect(await screen.findByText('ABC123')).toBeTruthy();
    expect(api.getOwnLabSettlement).toHaveBeenCalledWith(unitId, statement.id);
  });
});
