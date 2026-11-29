import { PharmacyDeliverySheet, parseSheetIds } from '@/components/admin/pharmacy-delivery-sheet';

export default async function Page({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { ids } = await searchParams;
  return <PharmacyDeliverySheet ids={parseSheetIds(ids)} />;
}
