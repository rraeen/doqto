import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { OrdersListPage } from '@/components/pharmacy/orders-list-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'My pharmacy orders', robots: { index: false } };

export default function PharmacyOrdersRoute() {
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="medium">
      <Suspense>
        <OrdersListPage />
      </Suspense>
    </Page>
  );
}
