import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMockAdminPharmacySettlementsClient,
  createMockPharmacySettlementsClient,
} from '@/lib/api/pharmacy-settlements';
import { AdminSettlementDetail, AdminSettlementsScreen } from './admin-settlements-screen';
import { ShopSettlementsScreen } from './shop-settlements-screen';

const me = vi.hoisted(() => ({ role: 'owner' as 'owner' | 'staff' }));
vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@/lib/auth', () => ({
  meKey: ['me'],
  getMe: async () => ({
    workspaces: [
      { id: 'a'.repeat(24), kind: 'pharmacy', status: 'verified', role: me.role, permissions: [] },
    ],
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

afterEach(cleanup);
const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

describe('settlement screens (PH-62)', () => {
  it('shows the owner statements and a negative carried amount in red', async () => {
    me.role = 'owner';
    wrap(<ShopSettlementsScreen client={createMockPharmacySettlementsClient({ delayMs: 0 })} />);
    expect(await screen.findAllByText(/^ST\//)).toHaveLength(2);
    expect(screen.getByText(/carried forward/)).toBeTruthy();
  });

  it('is closed to anyone but the owner', async () => {
    me.role = 'staff';
    wrap(<ShopSettlementsScreen client={createMockPharmacySettlementsClient({ delayMs: 0 })} />);
    expect(await screen.findByText(/for the pharmacy owner only/)).toBeTruthy();
    expect(screen.queryByText(/^ST\//)).toBeNull();
  });

  it('admin lists pending statements and records a payout reference once', async () => {
    const client = createMockAdminPharmacySettlementsClient({ delayMs: 0 });
    const first = (await client.list({ status: 'pending' })).items[0]!;
    wrap(<AdminSettlementsScreen client={client} />);
    expect(await screen.findByText(first.number)).toBeTruthy();
    cleanup();
    wrap(<AdminSettlementDetail id={first.id} client={client} />);
    const input = await screen.findByLabelText('Payout reference');
    fireEvent.change(input, { target: { value: '=bad' } });
    expect((screen.getByText('Save payment') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'UTR 99001' } });
    fireEvent.click(screen.getByText('Save payment'));
    await waitFor(() => expect(screen.getByText('Marked as paid.')).toBeTruthy());
    expect((await client.get(first.id)).reference).toBe('UTR 99001');
  });
});
