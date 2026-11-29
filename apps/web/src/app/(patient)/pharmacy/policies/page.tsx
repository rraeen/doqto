import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PoliciesPage } from '@/components/pharmacy/policies-page';
import { Page } from '@/components/shell/page';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Pharmacy notices', robots: { index: false } };

export default function PharmacyPoliciesRoute() {
  if (!env.pharmacyEnabled) notFound();
  return (
    <Page size="medium">
      <PoliciesPage />
    </Page>
  );
}
