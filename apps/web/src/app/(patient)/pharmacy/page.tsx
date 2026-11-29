import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PharmacyHome } from '@/components/pharmacy/pharmacy-home';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy' };

export default function PharmacyRoute() {
  // Off in live until the legal review is done (ADR 0011): the whole area does not exist.
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="wide">
      <Suspense>
        <PharmacyHome />
      </Suspense>
    </Page>
  );
}
