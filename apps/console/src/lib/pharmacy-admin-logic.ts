import { PHARMACY_HIDE_REASON_MIN } from '@doqto/shared';

export type LicenceState = 'expired' | 'soon' | 'ok' | 'unknown';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Where a drug licence stands against its end date (`YYYY-MM-DD`, the last valid day): expired
 * after that day, `soon` within 30 days of it. The reviewer sees this next to the date.
 */
export function licenceState(validUntil: string | null, now: Date): LicenceState {
  if (!validUntil || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return 'unknown';
  const end = Date.parse(`${validUntil}T23:59:59+05:30`);
  if (Number.isNaN(end)) return 'unknown';
  if (now.getTime() > end) return 'expired';
  return end - now.getTime() <= 30 * DAY_MS ? 'soon' : 'ok';
}

/** `null` when the reason is long enough to send (the same rule as the API). */
export function reasonProblem(reason: string): 'short' | null {
  return reason.trim().length < PHARMACY_HIDE_REASON_MIN ? 'short' : null;
}
