import { LabBookingDetail } from '@/components/admin/lab-bookings';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabBookingDetail id={id} />;
}
