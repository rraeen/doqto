import type { LabInvoice, LabRevenue } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LabInvoiceScreen } from './lab-invoice-screen';
import { LabRevenueScreen } from './lab-revenue-screen';

vi.mock('@/i18n/provider', () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key} ${JSON.stringify(vars)}` : key,
}));
const unitId = 'b'.repeat(24);
const role = vi.hoisted(() => ({ value: 'owner' as 'owner' | 'staff' }));
vi.mock('./lab-shared', () => ({
  useLabUnit: () => ({ unitId, unit: { id: unitId, role: role.value }, loading: false }),
  rupees: (p: number) => `Rs${p / 100}`,
}));
const api = vi.hoisted(() => ({ getLabRevenue: vi.fn(), getLabInvoice: vi.fn() }));
vi.mock('@/lib/lab-invoices-api', () => ({
  ...api,
  labRevenueKey: (...a: string[]) => ['r', ...a],
  labInvoiceKey: (...a: string[]) => ['i', ...a],
}));

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {ui}
    </QueryClientProvider>,
  );

const day = {
  day: '2026-11-10',
  bookings: 2,
  onlinePaise: 40_000,
  atLabPaise: 100_000,
  refundsPaise: 0,
  commissionPaise: 4000,
  netPaise: 136_000,
};
const revenue = (over: Partial<LabRevenue> = {}): LabRevenue => ({
  from: '2026-11-04',
  to: '2026-12-03',
  days: [day, { ...day, day: '2026-11-11', bookings: 0, onlinePaise: 0, atLabPaise: 0, commissionPaise: 0, netPaise: 0 }],
  groups: [
    { categoryId: 'c'.repeat(24), name: 'Blood', tests: 2, amountPaise: 80_000 },
    { categoryId: null, name: null, tests: 1, amountPaise: 60_000 },
  ],
  totals: { ...day },
  invoicesEnabled: true,
  invoices: [
    {
      bookingId: 'd'.repeat(24),
      number: 'LI/BBBBBB/2026-27/000001',
      bookingCode: 'K7Q2MX',
      issuedOn: '2026-11-10',
      totalPaise: 40_000,
      refundedPaise: 0,
    },
  ],
  ...over,
});

afterEach(() => {
  cleanup();
  role.value = 'owner';
  vi.clearAllMocks();
});

describe('lab revenue (LB-38)', () => {
  it('shows totals, the days with money, the groups and the invoices', async () => {
    api.getLabRevenue.mockResolvedValue(revenue());
    wrap(<LabRevenueScreen />);
    expect(await screen.findByText('LI/BBBBBB/2026-27/000001')).toBeTruthy();
    expect(screen.getAllByText('2026-11-10')).toHaveLength(2);
    expect(screen.queryByText('2026-11-11')).toBeNull();
    expect(screen.getByText('Blood')).toBeTruthy();
    expect(screen.getByText('lab.revenue.noGroup')).toBeTruthy();
    expect(screen.getByText('lab.invoice.taxPending')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'lab.revenue.open LI/BBBBBB/2026-27/000001' }).getAttribute('href'),
    ).toBe(`/lab/invoices/${'d'.repeat(24)}`);
  });

  it('says invoices are off', async () => {
    api.getLabRevenue.mockResolvedValue(revenue({ invoicesEnabled: false, invoices: [] }));
    wrap(<LabRevenueScreen />);
    expect(await screen.findByText('lab.revenue.invoicesOff')).toBeTruthy();
  });

  it('is not shown to staff', () => {
    role.value = 'staff';
    wrap(<LabRevenueScreen />);
    expect(api.getLabRevenue).not.toHaveBeenCalled();
    expect(screen.queryByText('lab.revenue.title')).toBeNull();
  });
});

describe('lab invoice sheet (LB-38)', () => {
  const inv: LabInvoice = {
    number: 'LI/BBBBBB/2026-27/000001',
    bookingCode: 'K7Q2MX',
    issuedOn: '2026-11-10',
    lab: { name: 'North Lab', address: '1 Road', city: 'Pune' },
    patientName: 'आशा वर्मा',
    lines: [{ name: 'CBC', pricePaise: 40_000 }],
    adjustmentPaise: 0,
    totalPaise: 40_000,
    paymentMethod: 'online',
    paymentMode: null,
    taxPercent: 0,
    taxPaise: 0,
    taxablePaise: 40_000,
    taxStatus: 'pending_accountant',
    refund: null,
  };

  it('prints the number, the Hindi name as written, and the pending tax note', async () => {
    api.getLabInvoice.mockResolvedValue(inv);
    wrap(<LabInvoiceScreen bookingId={'d'.repeat(24)} />);
    expect(await screen.findByText('LI/BBBBBB/2026-27/000001')).toBeTruthy();
    expect(screen.getByText('आशा वर्मा')).toBeTruthy();
    expect(screen.getByText('lab.invoice.taxPending')).toBeTruthy();
    expect(screen.getByText('lab.invoice.taxNone')).toBeTruthy();
    expect(screen.getByText('10-11-2026')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'lab.invoice.print' })).toBeTruthy();
  });
});
