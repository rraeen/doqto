import { PharmacyDeliveryDetail } from '@/components/admin/pharmacy-delivery-detail';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PharmacyDeliveryDetail orderId={id} />;
}
