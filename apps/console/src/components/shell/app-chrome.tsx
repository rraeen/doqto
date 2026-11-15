'use client';

import { AppShell, type NavGroup } from '@doqto/ui/app-shell';
import { Logo } from '@doqto/ui/logo';
import { LayoutGrid } from 'lucide-react';
import Link from 'next/link';
import { isApiError } from '@doqto/api-client';
import { Button, buttonVariants } from '@doqto/ui/button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useT } from '@/i18n/provider';
import {
  areaAt,
  canOpenArea,
  changePasswordPath,
  homeFor,
  servicesPath,
  loginPath,
  environmentTag,
  productName,
  tone,
  workspaces,
  type WorkspaceType,
} from '@/lib/app-config';
import { getMe, logout, meKey } from '@/lib/auth';
import { LanguageSwitch } from './language-switch';

/**
 * The signed-in frame for one workspace type: sidebar, top bar and content. It asks the API who
 * is signed in; nobody signed in goes to the sign-in page, and an account without this service goes
 * back to its panel. (The server checks access on every request; this only decides what to show.)
 */
export function AppChrome({ type, children }: { type: WorkspaceType; children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: meKey, queryFn: getMe, staleTime: 60_000, retry: false });
  const account = me.data;
  const signedOut = me.isError && isApiError(me.error) && me.error.status === 401;
  // Only an approved service opens a dashboard.
  const unit = account?.workspaces.find((w) => w.kind === type && w.status === 'verified');
  // A staff member may open only what the owner switched on: anything else shows a no-access page.
  const area = areaAt(type, pathname);
  const blocked = Boolean(unit && area && !canOpenArea(area.key, unit));
  useEffect(() => {
    if (signedOut) router.replace(loginPath);
    // A temporary password must be replaced before anything else.
    else if (account?.mustChangePassword) router.replace(changePasswordPath);
    // An account that does not have this service goes to the panel (or its only dashboard).
    else if (account && !unit) router.replace(servicesPath);
  }, [signedOut, account, unit, router]);
  async function signOut() {
    await logout().catch(() => undefined);
    queryClient.removeQueries({ queryKey: meKey });
    router.replace(loginPath);
  }
  const nav = useMemo<NavGroup[]>(
    () =>
      workspaces[type].groups
        .map((g) => ({
          label: t(g.labelKey as Parameters<typeof t>[0]),
          items: g.items
            .filter((i) => !unit || canOpenArea(i.key, unit))
            .map((i) => ({
              href: i.href,
              label: t(('nav.' + i.key) as Parameters<typeof t>[0]),
              icon: i.icon,
            })),
        }))
        // A group with nothing left in it (a staff member has no "manage" screens) is not shown.
        .filter((g) => g.items.length > 0),
    [t, type, unit],
  );
  return (
    <AppShell
      productName={productName}
      logo={<Logo markOnly />}
      environmentTag={environmentTag}
      tone={tone}
      nav={nav}
      activePath={pathname}
      LinkComponent={Link}
      workspace={
        <span className="text-sm font-semibold text-ink">
          {t(('workspaceTypes.' + type) as Parameters<typeof t>[0])}
        </span>
      }
      skipLabel={t('common.skip')}
      openMenuLabel={t('common.openMenu')}
      closeMenuLabel={t('common.closeMenu')}
      topbar={
        <div className="flex items-center gap-1 sm:gap-3">
          {account && (
            <span className="hidden text-sm text-ink-muted sm:inline">{account.name}</span>
          )}
          {account && (
            <Link
              href={servicesPath}
              aria-label={t('common.allServices')}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              {/* A narrow phone has no room for the words; the icon keeps the way back. */}
              <LayoutGrid className="size-4 sm:hidden" aria-hidden />
              <span className="hidden sm:inline">{t('common.allServices')}</span>
            </Link>
          )}
          <LanguageSwitch />
          <Button variant="outline" size="sm" onClick={signOut}>
            {t('common.signOut')}
          </Button>
        </div>
      }
    >
      {unit && blocked && !account?.mustChangePassword ? (
        <NoAccess home={homeFor(type)} />
      ) : unit && !account?.mustChangePassword ? (
        <>{children}</>
      ) : (
        <GateMessage failed={me.isError && !signedOut} />
      )}
    </AppShell>
  );
}

/** A staff member typed or followed an address the owner has not switched on for them. */
function NoAccess({ home }: { home: string }) {
  const t = useT();
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="text-xl font-bold text-ink">{t('noAccess.title')}</h1>
      <p className="text-sm text-ink-muted">{t('noAccess.body')}</p>
      <Link href={home} className={buttonVariants({ size: 'md' })}>
        {t('noAccess.back')}
      </Link>
    </div>
  );
}

function GateMessage({ failed }: { failed: boolean }) {
  const t = useT();
  return (
    <p role="status" className="p-6 text-sm text-ink-muted">
      {failed ? t('common.somethingWrong') : t('common.loading')}
    </p>
  );
}
