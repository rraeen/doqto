import {
  PHARMACY_DELIVERY_SLABS_MAX,
  PharmacyDeliveryFeeSlabsSchema,
  resolvePharmacyDeliveryFee,
  type PharmacyDeliveryFeeSlab,
} from '@doqto/shared';

/** A row being edited: text, so a half-typed number is not lost. `feeRupees` may have paise. */
export interface SlabRow {
  upToKm: string;
  feeRupees: string;
}

export type SlabProblem = 'km' | 'fee' | 'order' | 'empty' | 'too_many';

export const toRows = (slabs: readonly PharmacyDeliveryFeeSlab[]): SlabRow[] =>
  slabs.map((s) => ({ upToKm: String(s.upToKm), feeRupees: String(s.feePaise / 100) }));

const RUPEES = /^\d{1,6}(\.\d{1,2})?$/;

/**
 * The rows as slabs, or the problems found (row index and kind). Strictly ascending km, a fee in
 * rupees with at most two decimals, 1 to 20 rows. The same rules as the server.
 */
export function parseRows(
  rows: readonly SlabRow[],
):
  | { ok: true; slabs: PharmacyDeliveryFeeSlab[] }
  | { ok: false; problems: { row: number | null; kind: SlabProblem }[] } {
  const problems: { row: number | null; kind: SlabProblem }[] = [];
  if (rows.length === 0) problems.push({ row: null, kind: 'empty' });
  if (rows.length > PHARMACY_DELIVERY_SLABS_MAX) problems.push({ row: null, kind: 'too_many' });
  const slabs: PharmacyDeliveryFeeSlab[] = [];
  rows.forEach((r, i) => {
    const km = Number(r.upToKm);
    const kmOk = r.upToKm.trim() !== '' && Number.isFinite(km) && km > 0 && km <= 100;
    if (!kmOk) problems.push({ row: i, kind: 'km' });
    else if (slabs.length > 0 && i > 0 && km <= (slabs[i - 1]?.upToKm ?? 0)) {
      problems.push({ row: i, kind: 'order' });
    }
    const feeOk = RUPEES.test(r.feeRupees.trim());
    if (!feeOk) problems.push({ row: i, kind: 'fee' });
    slabs.push({
      upToKm: kmOk ? km : 0,
      feePaise: feeOk ? Math.round(Number(r.feeRupees) * 100) : 0,
    });
  });
  if (problems.length === 0 && !PharmacyDeliveryFeeSlabsSchema.safeParse(slabs).success) {
    problems.push({ row: null, kind: 'order' });
  }
  return problems.length === 0 ? { ok: true, slabs } : { ok: false, problems };
}

/** The "try a distance" calculator: the fee for a distance, or `'too_far'`, or `null` for no input. */
export function tryDistance(
  slabs: readonly PharmacyDeliveryFeeSlab[],
  text: string,
): { feePaise: number } | 'too_far' | null {
  const km = Number(text);
  if (text.trim() === '' || !Number.isFinite(km) || km < 0) return null;
  const r = resolvePharmacyDeliveryFee(slabs, km);
  return r ? { feePaise: r.feePaise } : 'too_far';
}

/** Moves a row up (-1) or down (+1). The km values stay in their rows, so reorder never breaks order silently. */
export function moveRow<T>(rows: readonly T[], index: number, by: -1 | 1): T[] {
  const j = index + by;
  if (j < 0 || j >= rows.length) return [...rows];
  const next = [...rows];
  [next[index], next[j]] = [next[j] as T, next[index] as T];
  return next;
}
