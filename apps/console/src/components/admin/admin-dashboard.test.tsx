import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listApplications } from '@/lib/admin-api';
import { listProviderTotals } from '@/lib/api/platform-reports';
import { getMe } from '@/lib/auth';
import { AdminDashboard } from './admin-dashboard';

vi.mock('@/i18n/admin', () => ({ useT: () => (key: string) => key }));
vi.mock('@/lib/admin-api', () => ({
  applicationsKey: () => ['applications'],
  listApplications: vi.fn(async () => ({ items: [], counts: { pending: 0 } })),
  unassignedShopsKey: ['unassigned'],
  listUnassignedShops: async () => ({ items: [] }),
}));
vi.mock('@/lib/auth', () => ({ meKey: ['me'], getMe: vi.fn(async () => ({})) }));
vi.mock('./admin-totals', () => ({ AdminTotals: () => null }));
vi.mock('./admin-zone-totals', () => ({ AdminZoneTotals: () => null }));
vi.mock('@/lib/api/platform-reports', () => ({
  providerTotalsKey: ['providers'],
  listProviderTotals: vi.fn(),
}));

const counts = (n: number) => ({ total: n, pending: n + 1, verified: n + 2, suspended: n + 3 });

function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AdminDashboard />
    </QueryClientProvider>,
  );
}

describe('dashboard provider totals (AD-07)', () => {
  beforeEach(() => {
    vi.mocked(listProviderTotals).mockReset();
  });

  it('shows the real counts on the four cards', async () => {
    vi.mocked(listProviderTotals).mockResolvedValue({
      doctors: counts(10),
      clinics: counts(20),
      labs: counts(30),
      pharmacies: counts(40),
    });
    show();
    await screen.findByText('10');
    const card = within(screen.getByText('kinds.pharmacies').closest('a')!);
    for (const n of ['40', '41', '42', '43']) expect(card.getByText(n)).toBeTruthy();
  });

  it('says it is loading', () => {
    vi.mocked(listProviderTotals).mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByRole('status').textContent).toBe('common.loading');
  });

  it('says when the counts could not be read', async () => {
    vi.mocked(listProviderTotals).mockRejectedValue(new Error('no'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('common.somethingWrong');
  });
});

describe('dashboard registration requests', () => {
  beforeEach(() => {
    vi.mocked(listApplications).mockClear();
    vi.mocked(listProviderTotals).mockResolvedValue({
      doctors: counts(1),
      clinics: counts(2),
      labs: counts(3),
      pharmacies: counts(4),
    });
  });

  const as = (role: string) =>
    vi.mocked(getMe).mockResolvedValue({ platformRoles: [role] } as never);

  it('shows them to someone who may read applications', async () => {
    as('verifier');
    show();
    expect(await screen.findByText('dashboard.requestsTitle')).toBeTruthy();
    expect(listApplications).toHaveBeenCalled();
  });

  it('neither asks for them nor shows them to someone who may not', async () => {
    as('support');
    show();
    await screen.findByText('kinds.pharmacies');
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(screen.queryByText('dashboard.requestsTitle')).toBeNull();
    expect(listApplications).not.toHaveBeenCalled();
  });
});
