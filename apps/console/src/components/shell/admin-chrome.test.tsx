import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminChrome } from './admin-chrome';

const replace = vi.fn();
let account: { platformRole: 'admin' | null; platformRoles: string[]; totpEnabled?: boolean };
let pathname = '/admin';

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/i18n/admin', () => ({ useT: () => (key: string) => key }));
vi.mock('./language-switch', () => ({ LanguageSwitch: () => null }));
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...actual,
    logout: vi.fn(),
    getMe: async () => ({
      id: 'a'.repeat(24),
      name: 'Anita',
      email: null,
      phone: null,
      username: null,
      mustChangePassword: false,
      language: 'en' as const,
      status: 'active' as const,
      platformRole: account.platformRole,
      platformRoles: account.platformRoles,
      totpEnabled: account.totpEnabled,
      workspaces: [],
    }),
  };
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AdminChrome>
        <p>the screen</p>
      </AdminChrome>
    </QueryClientProvider>,
  );
}

describe('admin frame and team roles (TM-01)', () => {
  beforeEach(() => {
    replace.mockClear();
    pathname = '/admin';
    account = { platformRole: null, platformRoles: ['verifier'] };
  });

  it('opens the admin area for a role other than the legacy admin flag', async () => {
    show();
    expect(await screen.findByText('the screen')).toBeTruthy();
    expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/admin')).toBe(true);
    expect(replace).not.toHaveBeenCalledWith('/services');
  });

  it('sends an account with no team role to their services and shows no admin nav', async () => {
    account = { platformRole: null, platformRoles: [] };
    show();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/services'));
    const hrefs = screen.queryAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs.some((href) => href?.startsWith('/admin'))).toBe(false);
    expect(screen.queryByText('the screen')).toBeNull();
  });

  it('stays on a forbidden page and says it is not allowed (TM-06)', async () => {
    pathname = '/admin/payments';
    show();
    expect(await screen.findByText('common.notAllowed')).toBeTruthy();
    expect(screen.queryByText('the screen')).toBeNull();
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs).not.toContain('/admin/payments');
    expect(hrefs).toContain('/admin/requests');
    expect(replace).not.toHaveBeenCalled();
  });

  it('shows a delivery person only their own page (TM-06, DL-04)', async () => {
    account = { platformRole: null, platformRoles: ['delivery'] };
    show();
    expect(await screen.findByText('common.notAllowed')).toBeTruthy();
    const hrefs = screen.queryAllByRole('link').map((link) => link.getAttribute('href'));
    // DL-04: their one page is My deliveries; every other admin page stays hidden.
    expect(hrefs.filter((href) => href?.startsWith('/admin'))).toEqual(['/admin/my-deliveries']);
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends an admin who has not set up an authenticator to that page', async () => {
    account = { platformRole: 'admin', platformRoles: ['super_admin'], totpEnabled: false };
    pathname = '/admin/requests';
    show();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/authenticator'));
    expect(screen.queryByText('the screen')).toBeNull();
  });

  it('keeps the authenticator page open before setup is finished', async () => {
    account = { platformRole: 'admin', platformRoles: ['super_admin'], totpEnabled: false };
    pathname = '/admin/authenticator';
    show();
    expect(await screen.findByText('the screen')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
