import { LabProblemDetail } from '@/components/admin/lab-problems';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabProblemDetail id={id} />;
}
