import { PharmacyOrderSlip } from '@/components/pharmacy/order-slip';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PharmacyOrderSlip orderId={id} />;
}
