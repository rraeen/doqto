import { ShopSettlementDetail } from '@/components/settlements/shop-settlements-screen';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ShopSettlementDetail id={id} />;
}
