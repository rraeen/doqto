import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { OrderPage } from '@/components/pharmacy/order-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy order', robots: { index: false } };

export default async function PharmacyOrderRoute({ params }: { params: Promise<{ id: string }> }) {
  if (!env.pharmacyEnabled) notFound();
  const { id } = await params;
  return (
    <Page size="medium">
      <Suspense>
        <OrderPage id={id} />
      </Suspense>
    </Page>
  );
}
