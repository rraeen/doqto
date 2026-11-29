import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CartPage } from '@/components/pharmacy/cart-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy cart' };

export default function PharmacyCartRoute() {
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="medium">
      <Suspense>
        <CartPage />
      </Suspense>
    </Page>
  );
}
