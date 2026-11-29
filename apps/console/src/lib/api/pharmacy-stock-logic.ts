import {
  AdjustPharmacyStockRequestSchema,
  PHARMACY_STOCK_DELTA_MAX,
  PHARMACY_STOCK_REASONS,
  applyPharmacyStockDelta,
  type AdjustPharmacyStockRequest,
  type PharmacyStockReason,
} from '@doqto/shared';

/** Pure rules for the stock dialog (PH-21). */

/**
 * The reasons a person may pick. Only the manual ones from the contract: the ones the server
 * writes itself (`order_placed`, `order_cancelled`, `import`) are never offered.
 */
export const STOCK_REASON_CHOICES: readonly PharmacyStockReason[] = PHARMACY_STOCK_REASONS;

/** Which way a reason moves stock: `received` adds, `damaged` and `expired` remove, `correction` is either. */
export function reasonDirection(reason: PharmacyStockReason): 'add' | 'remove' | 'either' {
  if (reason === 'received') return 'add';
  if (reason === 'damaged' || reason === 'expired') return 'remove';
  return 'either';
}

export type StockProblem = 'qtyInvalid' | 'qtyTooBig' | 'belowZero' | 'invalid';

export type AdjustmentResult =
  | { ok: true; request: AdjustPharmacyStockRequest; next: number }
  | { ok: false; problem: StockProblem };

/**
 * Turns what was typed into the request. `quantity` is a positive whole number; the sign comes
 * from the reason, or from `direction` for a correction. Never lets the count go below 0.
 */
export function buildAdjustment(input: {
  reason: PharmacyStockReason;
  quantity: string;
  direction: 'add' | 'remove';
  note: string;
  current: number;
}): AdjustmentResult {
  const text = input.quantity.trim();
  if (!/^\d+$/.test(text) || Number(text) === 0) return { ok: false, problem: 'qtyInvalid' };
  const qty = Number(text);
  if (qty > PHARMACY_STOCK_DELTA_MAX) return { ok: false, problem: 'qtyTooBig' };
  const way = reasonDirection(input.reason);
  const sign = (way === 'either' ? input.direction : way) === 'add' ? 1 : -1;
  const delta = sign * qty;
  const next = applyPharmacyStockDelta(input.current, delta);
  if (next === null) return { ok: false, problem: 'belowZero' };
  const note = input.note.trim();
  const parsed = AdjustPharmacyStockRequestSchema.safeParse({
    delta,
    reason: input.reason,
    ...(note ? { note } : {}),
  });
  if (!parsed.success) return { ok: false, problem: 'invalid' };
  return { ok: true, request: parsed.data, next };
}

/** `+5` or `-3` for the history list. */
export const signedDelta = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta));
