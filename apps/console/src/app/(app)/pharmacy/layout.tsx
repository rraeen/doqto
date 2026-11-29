import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppChrome } from '@/components/shell/app-chrome';
import { env } from '@/lib/env';

// Sign-in guarding is added with the accounts API (phase 2B); until then these are skeleton screens.
// With PHARMACY_ENABLED off (live default) the whole area, menu included, does not exist (PH-02).
export default function Layout({ children }: { children: ReactNode }) {
  if (!env.pharmacyEnabled) notFound();
  return <AppChrome type="pharmacy">{children}</AppChrome>;
}
