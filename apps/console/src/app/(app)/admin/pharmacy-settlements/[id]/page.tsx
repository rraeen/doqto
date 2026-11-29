import { AdminSettlementDetail } from '@/components/settlements/admin-settlements-screen';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminSettlementDetail id={id} />;
}
