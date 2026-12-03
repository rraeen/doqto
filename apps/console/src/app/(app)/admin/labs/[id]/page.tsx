import { LabListingDetail } from '@/components/admin/lab-listings';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabListingDetail unitId={id} />;
}
