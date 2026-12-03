import { DoctorDirectoryDetail } from '@/components/admin/doctor-directory';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DoctorDirectoryDetail id={id} />;
}
