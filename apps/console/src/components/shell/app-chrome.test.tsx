import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppChrome } from './app-chrome';

const replace = vi.fn();
let path = '/doctor/staff';
let permissions: string[] = ['queue'];
let role: 'owner' | 'staff' = 'staff';

vi.mock('next/navigation', () => ({
  usePathname: () => path,
  useRouter: () => ({ replace }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/i18n/provider', () => ({ useT: () => (key: string) => key }));
vi.mock('./language-switch', () => ({ LanguageSwitch: () => null }));
vi.mock('@/lib/auth', () => ({
  meKey: ['me'],
  logout: vi.fn(),
  getMe: async () => ({
    id: 'a'.repeat(24),
    name: 'Kiran',
    email: null,
    phone: null,
    username: 'kiran',
    mustChangePassword: false,
    language: 'en',
    status: 'active',
    platformRole: null,
    workspaces: [
      {
        id: 'b'.repeat(24),
        organizationId: 'c'.repeat(24),
        kind: 'doctor',
        name: 'Dr Test',
        status: 'verified',
        role,
        permissions,
        reviewNote: null,
      },
    ],
  }),
}));

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AppChrome type="doctor">
        <p>the screen</p>
      </AppChrome>
    </QueryClientProvider>,
  );
}

describe('the signed-in frame for a staff member', () => {
  beforeEach(() => {
    replace.mockClear();
    path = '/doctor/staff';
    permissions = ['queue'];
    role = 'staff';
  });

  it('shows a clear no-access page, not the screen and not a silent redirect, for a screen they do not have', async () => {
    show();
    expect((await screen.findByRole('alert')).textContent).toContain('noAccess.title');
    expect(screen.queryByText('the screen')).toBeNull();
    expect(screen.getByRole('link', { name: 'noAccess.back' }).getAttribute('href')).toBe(
      '/doctor',
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it('opens a screen that was switched on', async () => {
    path = '/doctor/queue';
    show();
    expect(await screen.findByText('the screen')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides the menu items that were not switched on', async () => {
    path = '/doctor';
    show();
    await screen.findByText('the screen');
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(links).toContain('/doctor/queue');
    for (const hidden of [
      '/doctor/messages',
      '/doctor/schedule',
      '/doctor/staff',
      '/doctor/profile',
    ]) {
      expect(links).not.toContain(hidden);
    }
  });

  it('lets the owner open the staff screen', async () => {
    role = 'owner';
    permissions = [];
    show();
    expect(await screen.findByText('the screen')).toBeTruthy();
  });
});
