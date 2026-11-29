import {
  PHARMACY_REVENUE_MAX_DAYS,
  hasPermission,
  pharmacyRevenueDays,
  type MemberRole,
  type PharmacyRevenueGranularity,
  type PharmacyRevenuePeriod,
} from '@doqto/shared';
import { istToday, shiftDate } from '@/lib/dates';

export const RANGE_PRESETS = ['today', '7d', '30d', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export interface DateRange {
  from: string;
  to: string;
}

/** The days a preset covers, ending today in India. `custom` is chosen by the person. */
export function presetRange(preset: Exclude<RangePreset, 'custom'>, now: Date): DateRange {
  const to = istToday(now);
  const days = preset === 'today' ? 1 : preset === '7d' ? 7 : 30;
  return { from: shiftDate(to, -(days - 1)), to };
}

/** Why a custom range cannot be asked for, or `null`. */
export function rangeProblem(from: string, to: string): 'missing' | 'reversed' | 'tooLong' | null {
  if (!from || !to) return 'missing';
  const days = pharmacyRevenueDays(from, to);
  if (days < 1) return 'reversed';
  return days > PHARMACY_REVENUE_MAX_DAYS ? 'tooLong' : null;
}

/** Days for a short range, weeks for a medium one, months for a long one: a chart that stays readable. */
export function granularityFor(range: DateRange): PharmacyRevenueGranularity {
  const days = pharmacyRevenueDays(range.from, range.to);
  return days <= 45 ? 'day' : days <= 180 ? 'week' : 'month';
}

/** What the chart draws: one bar per period, scaled to the biggest. */
export interface Bar {
  start: string;
  salesPaise: number;
  /** 0 to 1. */
  ratio: number;
}

export function bars(periods: readonly PharmacyRevenuePeriod[]): Bar[] {
  const max = periods.reduce((m, p) => Math.max(m, p.deliveredSalesPaise), 0);
  return periods.map((p) => ({
    start: p.start,
    salesPaise: p.deliveredSalesPaise,
    ratio: max === 0 ? 0 : p.deliveredSalesPaise / max,
  }));
}

/** The name of a period for a chart or table: `28 Nov`, or `Nov 2026` for a month. */
export function periodLabel(start: string, granularity: PharmacyRevenueGranularity): string {
  const d = new Date(`${start}T00:00:00Z`);
  if (granularity === 'month') {
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(d);
  }
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
}

export const formatRupees = (paise: number): string =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

/** What a member of the pharmacy may see on the dashboard. */
export interface DashboardRights {
  /** Sales and money: owner and manager (`shopSettings`), never a pharmacist. */
  revenue: boolean;
  orders: boolean;
  dispatch: boolean;
  products: boolean;
}

export function dashboardRights(member: {
  role: MemberRole;
  permissions: readonly string[];
}): DashboardRights {
  return {
    revenue: hasPermission(member, 'shopSettings'),
    orders: hasPermission(member, 'orders'),
    dispatch: hasPermission(member, 'dispatch'),
    products: hasPermission(member, 'products'),
  };
}
