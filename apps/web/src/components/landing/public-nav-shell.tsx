'use client';

import type { ReactNode } from 'react';
import { useScrolled } from '@/components/shell/use-scrolled';
import { cn } from '@/lib/cn';

/** Landing / marketing nav: the same floating pill as the signed-in `AppHeader`. */
export function PublicNavShell({ children }: { children: ReactNode }) {
  const scrolled = useScrolled();
  return (
    <div className="fixed inset-x-0 top-0 z-50 flex justify-center bg-transparent px-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6 sm:pt-3">
      <header
        className={cn(
          'relative grid w-full max-w-[1100px] grid-cols-[auto_1fr_auto] items-center gap-3 rounded-full px-3 py-2 transition-[background-color,box-shadow] duration-300 sm:px-4',
          scrolled ? 'glass-bar' : 'md:glass-bar',
        )}
      >
        {children}
      </header>
    </div>
  );
}
