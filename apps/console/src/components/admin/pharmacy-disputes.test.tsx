import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockPharmacyAdmin } from '@/lib/api/pharmacy-admin-mock';
import { createMockPharmacyDisputesClient } from '@/lib/api/pharmacy-disputes';
import { PharmacyAdminDetail } from './pharmacy-admin';
import { PharmacyDisputeDetail, PharmacyDisputeQueue, rupeesToPaise } from './pharmacy-disputes';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/lib/admin-api', () => ({ authErrorKey: () => 'authError.generic' }));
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
const DISPUTE = '0'.repeat(21) + '1f4';
const UNIT = '0'.repeat(23) + '1';

afterEach(cleanup);

describe('pharmacy disputes queue (PH-64)', () => {
  it('marks a dispute that has been open for more than 24 hours (SP-04)', async () => {
    const now = new Date('2026-11-29T12:00:00.000Z');
    const row = (openedAt: string, orderNumber: string) => ({
      id: orderNumber.replace(/\W/g, '').padEnd(24, '0').slice(0, 24),
      orderId: 'b'.repeat(24),
      orderNumber,
      shopName: 'City Chemist',
      kind: 'wrong_item' as const,
      status: 'open' as const,
      openedAt,
      resolutionNote: null,
      refundedPaise: 0,
      resolvedAt: null,
    });
    const client = {
      list: async () => ({
        items: [
          row('2026-11-28T10:00:00.000Z', 'PH-OLD'),
          row('2026-11-29T11:00:00.000Z', 'PH-NEW'),
        ],
        nextCursor: null,
        total: 2,
      }),
    };
    wrap(<PharmacyDisputeQueue client={client as never} now={now} />);
    const oldRow = (await screen.findByText('PH-OLD')).closest('li');
    const newRow = screen.getByText('PH-NEW').closest('li');
    expect(oldRow?.textContent).toContain('pharmacyDisputes.aged');
    expect(newRow?.textContent).not.toContain('pharmacyDisputes.aged');
  });

  it('lists open disputes and filters by status', async () => {
    wrap(<PharmacyDisputeQueue client={createMockPharmacyDisputesClient()} />);
    expect(await screen.findByText('PH-20261127-1000')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'pharmacyDisputes.tab.resolved' }));
    expect(await screen.findByText('pharmacyDisputes.empty')).toBeTruthy();
  });

  it('parses rupees to paise', () => {
    expect(rupeesToPaise('125')).toBe(12500);
    expect(rupeesToPaise('12.5')).toBe(1250);
    expect(rupeesToPaise('0')).toBeNull();
    expect(rupeesToPaise('abc')).toBeNull();
  });

  it('refuses a refund above the cap, then resolves within it', async () => {
    const client = createMockPharmacyDisputesClient();
    const resolve = vi.spyOn(client, 'resolve');
    wrap(<PharmacyDisputeDetail id={DISPUTE} client={client} />);
    await screen.findByText('pharmacyDisputes.resolveTitle');
    fireEvent.click(screen.getByLabelText('pharmacyDisputes.status.refunded'));
    const amount = await screen.findByLabelText('pharmacyDisputes.amount');
    fireEvent.change(screen.getByLabelText('pharmacyDisputes.note'), {
      target: { value: 'Wrong strength sent' },
    });
    await waitFor(() => expect(screen.getByText(/amountHint/).textContent).toContain('250'));
    fireEvent.change(amount, { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDisputes.confirm' }));
    expect((await screen.findByRole('alert')).textContent).toContain('amountTooHigh');
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDisputes.confirm' }));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith(DISPUTE, {
        outcome: 'refunded',
        note: 'Wrong strength sent',
        refundPaise: 10000,
      }),
    );
    expect(await screen.findByText('pharmacyDisputes.done')).toBeTruthy();
  });

  it('needs a note', async () => {
    const client = createMockPharmacyDisputesClient();
    wrap(<PharmacyDisputeDetail id={DISPUTE} client={client} />);
    await screen.findByText('pharmacyDisputes.resolveTitle');
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDisputes.confirm' }));
    expect((await screen.findByRole('alert')).textContent).toBe('pharmacyDisputes.noteShort');
  });
});

describe('commission and suspension on the pharmacy page (PH-64)', () => {
  it('saves a commission into the history, rejects a bad percent', async () => {
    const client = new MockPharmacyAdmin();
    wrap(<PharmacyAdminDetail unitId={UNIT} client={client} />);
    const input = await screen.findByLabelText('pharmacyControls.newPercent');
    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyControls.save' }));
    expect(await screen.findByText('pharmacyControls.percentInvalid')).toBeTruthy();
    fireEvent.change(input, { target: { value: '7.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyControls.save' }));
    expect(await screen.findByText('pharmacyControls.reasonShort')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('pharmacyControls.note'), {
      target: { value: 'New shop deal' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyControls.save' }));
    expect(await screen.findByText(/0% → 7.5%/)).toBeTruthy();
  });

  it('suspends with a reason, shows it, and reinstates', async () => {
    const client = new MockPharmacyAdmin();
    wrap(<PharmacyAdminDetail unitId={UNIT} client={client} />);
    const reason = await screen.findByLabelText('pharmacyControls.reason');
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyControls.suspend' }));
    expect(await screen.findByText('pharmacyControls.reasonShort')).toBeTruthy();
    fireEvent.change(reason, { target: { value: 'Licence check failed' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyControls.suspend' }));
    fireEvent.click(await screen.findByRole('button', { name: 'pharmacyControls.reinstate' }));
    expect(screen.getByText(/Licence check failed/)).toBeTruthy();
    expect(await screen.findByLabelText('pharmacyControls.reason')).toBeTruthy();
  });
});

describe('dispute tabs on a phone (AD-08)', () => {
  it('wrap onto a second line', () => {
    wrap(<PharmacyDisputeQueue client={createMockPharmacyDisputesClient()} />);
    expect(screen.getByRole('tablist').className).toContain('flex-wrap');
  });
});
