import { ClinicDirectoryDetail } from '@/components/admin/clinic-directory';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClinicDirectoryDetail id={id} />;
}
