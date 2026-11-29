import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ShopPage } from '@/components/pharmacy/shop-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy' };

export default async function PharmacyShopRoute({ params }: { params: Promise<{ slug: string }> }) {
  if (!env.pharmacyEnabled) notFound();
  const { slug } = await params;
  return (
    <Page size="wide">
      <Suspense>
        <ShopPage slug={slug} />
      </Suspense>
    </Page>
  );
}
