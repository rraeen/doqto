'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Logo } from './logo';
import { useScrolled } from './use-scrolled';

/**
 * Floating pill header shared by the patient, clinic, admin and sign-in shells. On a desktop it is
 * always a glass bar; on a phone it is transparent at the top of a page and turns to glass once
 * you scroll, so content passing underneath stays readable. `center` holds the desktop
 * links; on phones the bottom nav takes over (the header shows the logo and account actions).
 */
export function AppHeader({
  href = '/',
  badge,
  center,
  right,
  className,
}: {
  href?: string;
  badge?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
  /** Extra classes for the outer header. */
  className?: string;
}) {
  const scrolled = useScrolled();
  const pathname = usePathname();
  // Chat uses its own header on phones; hide this bar there even when `showOnMobile`.
  if (/^\/consult\/[^/]+/.test(pathname)) className = cn('max-md:hidden', className);
  return (
    <header
      className={cn(
        'sticky top-0 z-40 w-full bg-transparent px-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pt-[max(0.75rem,env(safe-area-inset-top))]',
        className,
      )}
    >
      <div
        className={cn(
          'mx-auto grid max-w-[1100px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-full px-3 py-2 transition-[background-color,box-shadow] duration-300 sm:gap-3 sm:px-4',
          scrolled ? 'glass-bar' : 'md:glass-bar',
        )}
      >
        <Link href={href} className="flex items-center gap-2 pl-2 sm:pl-0">
          <Logo />
          {badge}
        </Link>
        <div className="hidden justify-center md:flex">{center}</div>
        <div className="col-start-3 flex min-w-0 items-center justify-end gap-1.5 sm:gap-3 md:col-start-auto">
          {right}
        </div>
      </div>
    </header>
  );
}
