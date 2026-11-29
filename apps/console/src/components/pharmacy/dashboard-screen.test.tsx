import { ApiError } from '@doqto/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMockPharmacyAlertsClient,
  type PharmacyAlertsClient,
} from '@/lib/api/pharmacy-alerts';
import { createMockPharmacyRevenueClient } from '@/lib/api/pharmacy-revenue';
import { dashboardRights, type DashboardRights } from '@/lib/api/pharmacy-revenue-logic';
import { PharmacyDashboardPanel } from './dashboard-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@/lib/auth', () => ({ getMe: vi.fn(), meKey: ['me'] }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const NOW = new Date('2026-11-28T08:00:00Z');
const unit = 'a'.repeat(24);
const owner: DashboardRights = dashboardRights({ role: 'owner', permissions: [] });
const pharmacist: DashboardRights = dashboardRights({
  role: 'staff',
  permissions: ['orders', 'products', 'categories'],
});

afterEach(cleanup);

function setup(
  rights: DashboardRights = owner,
  client = createMockPharmacyRevenueClient({ delayMs: 0 }),
  locale: 'en' | 'hi' = 'en',
  alertsClient: PharmacyAlertsClient = createMockPharmacyAlertsClient({ delayMs: 0, empty: true }),
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PharmacyDashboardPanel
        unitId={unit}
        rights={rights}
        client={client}
        alertsClient={alertsClient}
        nowOverride={NOW}
        localeOverride={locale}
      />
    </QueryClientProvider>,
  );
  return client;
}

describe('the pharmacy dashboard for the owner', () => {
  it('shows the six figures, the amount owed now, the chart, the tables and the ended orders', async () => {
    setup();
    expect(await screen.findByText('Delivered sales')).toBeTruthy();
    for (const label of [
      'Orders delivered',
      'Average order',
      'Doqto commission',
      'Net for you',
      'Awaiting delivery',
      'Doqto owes you now',
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByRole('img', { name: /Bar chart of delivered sales by day/ })).toBeTruthy();
    expect(screen.getByText('Top products')).toBeTruthy();
    expect(screen.getByText('Sales by category')).toBeTruthy();
    expect(screen.getByText('Orders that did not go through')).toBeTruthy();
    expect(screen.getByText('Delivery fees')).toBeTruthy();
  });

  it('draws one bar and one table row for each day, so the chart has an accessible form', async () => {
    setup();
    await screen.findByRole('img', { name: /Bar chart/ });
    expect(screen.getAllByTestId('bar')).toHaveLength(30);
    const table = screen.getByRole('table', { name: 'Sales by day as a table' });
    expect(within(table).getAllByRole('row')).toHaveLength(31); // 30 days and the header
    expect(within(table).getAllByRole('rowheader').length).toBe(30);
  });

  it('shows the same figures in the KPI cards and in the table totals', async () => {
    const client = createMockPharmacyRevenueClient({ delayMs: 0 });
    const r = await client.get(unit, { from: '2026-10-30', to: '2026-11-28', granularity: 'day' });
    setup(owner, client);
    await screen.findByText('Delivered sales');
    const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
    expect(
      screen.getAllByText(fmt.format(r.totals.deliveredSalesPaise / 100)).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(fmt.format(r.totals.netPaise / 100)).length).toBeGreaterThan(0);
  });

  it('asks for the right days when the period changes', async () => {
    const client = createMockPharmacyRevenueClient({ delayMs: 0 });
    const spy = vi.spyOn(client, 'get');
    setup(owner, client);
    await screen.findByText('Delivered sales');
    expect(spy).toHaveBeenLastCalledWith(unit, {
      from: '2026-10-30',
      to: '2026-11-28',
      granularity: 'day',
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Today' }));
    await waitFor(() =>
      expect(spy).toHaveBeenLastCalledWith(unit, {
        from: '2026-11-28',
        to: '2026-11-28',
        granularity: 'day',
      }),
    );
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() =>
      expect(spy).toHaveBeenLastCalledWith(unit, {
        from: '2026-11-22',
        to: '2026-11-28',
        granularity: 'day',
      }),
    );
    expect(screen.getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe('true');
  });

  it('takes a custom range, checks it first, and shows weeks for a long one', async () => {
    const client = createMockPharmacyRevenueClient({ delayMs: 0 });
    const spy = vi.spyOn(client, 'get');
    setup(owner, client);
    await screen.findByText('Delivered sales');
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    const [from, to] = screen.getAllByLabelText(/^(From|To)$/);
    fireEvent.change(from!, { target: { value: '2026-11-20' } });
    fireEvent.change(to!, { target: { value: '2026-11-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('The end date is before the start date.')).toBeTruthy();
    fireEvent.change(from!, { target: { value: '2025-01-01' } });
    fireEvent.change(to!, { target: { value: '2026-11-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('The range can be at most 400 days.')).toBeTruthy();
    fireEvent.change(from!, { target: { value: '2026-08-01' } });
    fireEvent.change(to!, { target: { value: '2026-11-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    await waitFor(() =>
      expect(spy).toHaveBeenLastCalledWith(unit, {
        from: '2026-08-01',
        to: '2026-11-10',
        granularity: 'week',
      }),
    );
    expect(await screen.findByRole('img', { name: /sales by week/ })).toBeTruthy();
  });

  it('shows an empty state for a shop with no sales', async () => {
    setup(owner, createMockPharmacyRevenueClient({ delayMs: 0, empty: true }));
    expect(await screen.findByText('No sales yet')).toBeTruthy();
  });

  it('shows an error with a way to try again, and says so when the server refuses', async () => {
    const bad = createMockPharmacyRevenueClient({ delayMs: 0 });
    bad.get = vi.fn().mockRejectedValue(new Error('down'));
    setup(owner, bad);
    expect(await screen.findByText(/Could not load the figures/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    cleanup();
    const refused = createMockPharmacyRevenueClient({ delayMs: 0 });
    refused.get = vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x', {}));
    setup(owner, refused);
    expect(await screen.findByText(/Only the owner and managers can see sales/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('is in Hindi when asked', async () => {
    setup(owner, createMockPharmacyRevenueClient({ delayMs: 0 }), 'hi');
    expect(await screen.findByText('पहुँचाई गई बिक्री')).toBeTruthy();
    expect(screen.getByText('Doqto को अभी देना है')).toBeTruthy();
  });

  it('gives every control a tap target of at least 44 px', async () => {
    setup();
    await screen.findByText('Delivered sales');
    for (const r of screen.getAllByRole('radio')) expect(r.className).toMatch(/min-h-11/);
    for (const l of screen.getByRole('navigation', { name: 'Quick links' }).querySelectorAll('a')) {
      expect(l.className).toMatch(/min-h-11/);
    }
  });
});

describe('the dashboard for a pharmacist', () => {
  it('shows the quick links they may use and no money, and never asks for the revenue', async () => {
    const client = createMockPharmacyRevenueClient({ delayMs: 0 });
    const spy = vi.spyOn(client, 'get');
    setup(pharmacist, client);
    const nav = await screen.findByRole('navigation', { name: 'Quick links' });
    expect(within(nav).getByRole('link', { name: /Orders/ })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /Products and stock/ })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: /Pack and hand over/ })).toBeNull();
    expect(screen.getByText('Sales and earnings are for the owner and managers.')).toBeTruthy();
    expect(screen.queryByText('Delivered sales')).toBeNull();
    expect(screen.queryByText('Doqto commission')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('the owner sees all three quick links', async () => {
    setup();
    const nav = await screen.findByRole('navigation', { name: 'Quick links' });
    expect(within(nav).getAllByRole('link')).toHaveLength(3);
  });

  it('staff with no permissions see no links and no money', async () => {
    setup(dashboardRights({ role: 'staff', permissions: [] }));
    await screen.findByText('Sales and earnings are for the owner and managers.');
    expect(screen.queryByRole('navigation', { name: 'Quick links' })).toBeNull();
  });
});

describe('the stock alerts card (PH-65)', () => {
  it('shows low-stock and expiring products with a link to the filtered product list', async () => {
    const client = createMockPharmacyRevenueClient({ delayMs: 0 });
    setup(pharmacist, client, 'en', createMockPharmacyAlertsClient({ delayMs: 0 }));
    const card = await screen.findByRole('region', { name: 'Stock alerts' });
    expect(await within(card).findByText('Low or out of stock (3)')).toBeTruthy();
    expect(within(card).getByText('Cough syrup')).toBeTruthy();
    expect(within(card).getByText('Stock 5, alert at 5')).toBeTruthy();
    expect(within(card).getByText('Expiring within 30 days or expired (2)')).toBeTruthy();
    expect(within(card).getByText('Expired 2026-01-01 (stock 8)')).toBeTruthy();
    expect(
      within(card).getByRole('link', { name: 'See low-stock products' }).getAttribute('href'),
    ).toBe('/pharmacy/products?stock=low');
  });

  it('says so when nothing needs attention', async () => {
    setup(owner);
    expect(await screen.findByText(/Nothing needs attention/)).toBeTruthy();
  });

  it('is not shown, nor asked for, without the products permission', async () => {
    const alertsClient = { get: vi.fn() };
    setup(
      dashboardRights({ role: 'staff', permissions: ['orders'] }),
      undefined,
      'en',
      alertsClient,
    );
    await screen.findByText('Orders');
    expect(screen.queryByRole('region', { name: 'Stock alerts' })).toBeNull();
    expect(alertsClient.get).not.toHaveBeenCalled();
  });

  it('shows an error with a retry, and is in Hindi when asked', async () => {
    const alertsClient = { get: vi.fn().mockRejectedValue(new Error('x')) };
    setup(owner, undefined, 'hi', alertsClient);
    expect(await screen.findByText(/स्टॉक अलर्ट लोड नहीं हो सके/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'स्टॉक अलर्ट' })).toBeTruthy();
  });
});
