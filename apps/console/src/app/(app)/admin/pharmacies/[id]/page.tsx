import { PharmacyAdminDetail } from '@/components/admin/pharmacy-admin';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PharmacyAdminDetail unitId={id} />;
}
