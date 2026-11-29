import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AddressBookPage } from '@/components/pharmacy/address-book-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Delivery addresses', robots: { index: false } };

export default function PharmacyAddressesRoute() {
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="medium">
      <Suspense>
        <AddressBookPage />
      </Suspense>
    </Page>
  );
}
