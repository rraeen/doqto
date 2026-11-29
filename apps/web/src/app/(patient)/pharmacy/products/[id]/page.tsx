import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ProductPage } from '@/components/pharmacy/product-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy product' };

export default async function PharmacyProductRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!env.pharmacyEnabled) notFound();
  const { id } = await params;
  return (
    <Page size="medium">
      <Suspense>
        <ProductPage id={id} />
      </Suspense>
    </Page>
  );
}
