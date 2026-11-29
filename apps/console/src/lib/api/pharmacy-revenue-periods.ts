import type { PharmacyRevenueGranularity } from '@doqto/shared';
import { shiftDate } from '@/lib/dates';

/** `2026-11-28` plus `n` days. */
export const addDaysTo = (day: string, n: number): string => shiftDate(day, n);

/** The day a period starts on: the day, its Monday, or the 1st of its month (the API does the same). */
export function startOfPeriod(day: string, granularity: PharmacyRevenueGranularity): string {
  if (granularity === 'day') return day;
  if (granularity === 'month') return `${day.slice(0, 7)}-01`;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDate(day, -((dow + 6) % 7));
}
