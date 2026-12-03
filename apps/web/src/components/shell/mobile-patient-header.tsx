'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AccountChip } from '@/components/shell/account-chip';
import { Logo } from '@/components/shell/logo';
import { NotificationsBell } from '@/components/shell/notifications-bell';
import { useScrolled } from '@/components/shell/use-scrolled';
import { cn } from '@/lib/cn';

function isConsultChatPath(pathname: string) {
  return /^\/consult\/[^/]+/.test(pathname);
}

/** Phones: logo, notifications, account — same bar on home and all patient routes. */
export function MobilePatientHeader() {
  const pathname = usePathname();
  const scrolled = useScrolled();
  if (isConsultChatPath(pathname)) return null;

  return (
    <header
      className={cn(
        'sticky top-0 z-30 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:hidden',
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-3 rounded-full px-3 py-2 transition-[background-color,box-shadow] duration-300',
          scrolled && 'glass-bar',
        )}
      >
        <Link href="/" aria-label="Doqto" className="min-w-0 shrink">
          <Logo />
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          <NotificationsBell />
          <AccountChip />
        </div>
      </div>
    </header>
  );
}
