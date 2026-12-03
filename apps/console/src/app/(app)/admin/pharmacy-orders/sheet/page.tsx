import { PharmacyDeliverySheet } from '@/components/admin/pharmacy-delivery-sheet';
import { parseSheetIds } from '@/lib/api/pharmacy-delivery-logic';

export default async function Page({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { ids } = await searchParams;
  return <PharmacyDeliverySheet ids={parseSheetIds(ids)} />;
}
