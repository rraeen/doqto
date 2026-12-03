import { LabInvoiceScreen } from '@/components/lab/lab-invoice-screen';

export default async function Page({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  return <LabInvoiceScreen bookingId={bookingId} />;
}
