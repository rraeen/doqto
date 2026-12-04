'use client';

import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Match only the exact path (for section roots like `/` or `/clinic`). */
  exact?: boolean;
}

export function isActive(pathname: string, item: Pick<NavItem, 'href' | 'exact'>) {
  return item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The phone bar: a floating dock whose current item lifts into a violet pill. */
export function BottomNav({ items, label }: { items: NavItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={label}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:hidden"
    >
      <ul className="nav-dock pointer-events-auto flex w-full max-w-md px-1.5 py-2">
        {items.map((item) => {
          const active = isActive(pathname, item);
          const Icon = item.icon;
          return (
            <li key={item.href} className="min-w-0 flex-auto">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group flex min-h-14 flex-col items-center justify-center gap-1 text-[length:clamp(0.6rem,2.9vw,0.72rem)] leading-tight',
                  active ? 'font-bold text-brand-700' : 'font-medium text-ink-muted',
                )}
              >
                <span
                  data-slot="nav-icon"
                  className={cn(
                    'flex h-[34px] w-[min(52px,100%)] items-center justify-center rounded-full transition-[box-shadow,translate] duration-200',
                    active ? 'neu-glow -translate-y-0.5' : 'group-active:neu-inset',
                  )}
                >
                  <Icon className="size-[21px]" aria-hidden strokeWidth={active ? 2.2 : 1.8} />
                </span>
                <span className="max-w-full truncate px-0.5">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Desktop links for the header; hidden on phones, where `BottomNav` is used. */
export function TopNav({ items, label }: { items: NavItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      <ul className="flex items-center gap-0.5 lg:gap-1">
        {items.map((item) => {
          const active = isActive(pathname, item);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-2 text-[0.8125rem] font-bold transition-shadow lg:px-3.5 lg:text-sm xl:px-3',
                  active ? 'neu-glow' : 'text-ink hover:bg-white/70 hover:text-brand-700',
                )}
              >
                <Icon className="hidden size-4 xl:block" aria-hidden />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
