import { PharmacyDisputeDetail } from '@/components/admin/pharmacy-disputes';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PharmacyDisputeDetail id={id} />;
}
