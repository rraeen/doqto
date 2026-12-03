import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LabInvoiceView } from '@/components/labs/lab-invoice';
import { Page } from '@/components/shell/page';

export const metadata: Metadata = { title: 'Lab invoice', robots: { index: false } };

export default async function LabInvoiceRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Page size="medium">
      <Suspense>
        <LabInvoiceView id={id} />
      </Suspense>
    </Page>
  );
}
