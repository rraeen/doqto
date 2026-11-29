/**
 * The order of shops in the patient list (PH-31; ADR 0008, 0011): distance and availability
 * only. The input type below is deliberately small. It has no commission, payment, settlement
 * or any other money field, so none can reach the order. Do not add one.
 *
 * Order: nearest first (distance to one decimal, the way the card shows it); shops with no
 * distance (no `near`, or no map pin) come after those with one; at the same distance a shop
 * that is open comes before a closed one; then by name, then id, so pages never repeat or skip.
 */
export interface ShopRankInput {
  id: string;
  name: string;
  /** Kilometres, or `null` when unknown. */
  distanceKm: number | null;
  /** Taking orders now (availability). */
  open: boolean;
}

export function compareShops(a: ShopRankInput, b: ShopRankInput): number {
  const da = a.distanceKm === null ? Number.POSITIVE_INFINITY : a.distanceKm;
  const db = b.distanceKm === null ? Number.POSITIVE_INFINITY : b.distanceKm;
  if (da !== db) return da < db ? -1 : 1;
  if (a.open !== b.open) return a.open ? -1 : 1;
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (byName !== 0) return byName;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Ids of the shops in list order. */
export function rankShops(shops: readonly ShopRankInput[]): string[] {
  return [...shops].sort(compareShops).map((s) => s.id);
}
