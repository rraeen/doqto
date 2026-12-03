import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LabBookingSummary } from '@/components/labs/lab-booking-summary';
import { Page } from '@/components/shell/page';

export const metadata: Metadata = { title: 'Lab booking summary', robots: { index: false } };

export default async function LabBookingSummaryRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Page size="medium">
      <Suspense>
        <LabBookingSummary id={id} />
      </Suspense>
    </Page>
  );
}
