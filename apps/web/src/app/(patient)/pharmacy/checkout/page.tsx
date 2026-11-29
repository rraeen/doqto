import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CheckoutPage } from '@/components/pharmacy/checkout-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false } };

export default function PharmacyCheckoutRoute() {
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="medium">
      <Suspense>
        <CheckoutPage />
      </Suspense>
    </Page>
  );
}
