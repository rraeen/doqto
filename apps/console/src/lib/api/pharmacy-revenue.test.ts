import { PHARMACY_ROLE_PERMISSIONS, PharmacyRevenueSchema } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { createMockPharmacyRevenueClient } from './pharmacy-revenue';
import {
  bars,
  dashboardRights,
  formatRupees,
  granularityFor,
  periodLabel,
  presetRange,
  rangeProblem,
} from './pharmacy-revenue-logic';
import { startOfPeriod } from './pharmacy-revenue-periods';

const NOW = new Date('2026-11-28T08:00:00Z'); // 13:30 on 28 November in India

describe('ranges', () => {
  it('today, 7 days and 30 days end today in India', () => {
    expect(presetRange('today', NOW)).toEqual({ from: '2026-11-28', to: '2026-11-28' });
    expect(presetRange('7d', NOW)).toEqual({ from: '2026-11-22', to: '2026-11-28' });
    expect(presetRange('30d', NOW)).toEqual({ from: '2026-10-30', to: '2026-11-28' });
  });
  it('uses the Indian day, not the browser day (19:00 UTC is already tomorrow in India)', () => {
    expect(presetRange('today', new Date('2026-11-28T19:00:00Z')).to).toBe('2026-11-29');
  });
  it('checks a custom range like the API does', () => {
    expect(rangeProblem('', '2026-11-28')).toBe('missing');
    expect(rangeProblem('2026-11-28', '2026-11-01')).toBe('reversed');
    expect(rangeProblem('2025-01-01', '2026-11-28')).toBe('tooLong');
    expect(rangeProblem('2025-10-25', '2026-11-28')).toBeNull(); // exactly 400 days
    expect(rangeProblem('2026-11-28', '2026-11-28')).toBeNull();
  });
  it('shows days for a short range, weeks for a medium one and months for a long one', () => {
    expect(granularityFor({ from: '2026-11-01', to: '2026-11-30' })).toBe('day');
    expect(granularityFor({ from: '2026-10-01', to: '2026-11-14' })).toBe('day'); // 45 days
    expect(granularityFor({ from: '2026-10-01', to: '2026-11-15' })).toBe('week'); // 46 days
    expect(granularityFor({ from: '2026-05-01', to: '2026-10-27' })).toBe('week'); // 180 days
    expect(granularityFor({ from: '2026-05-01', to: '2026-10-28' })).toBe('month');
  });
  it('starts weeks on Monday and months on the 1st, as the API does', () => {
    expect(startOfPeriod('2026-12-06', 'week')).toBe('2026-11-30');
    expect(startOfPeriod('2026-11-30', 'week')).toBe('2026-11-30');
    expect(startOfPeriod('2026-12-15', 'month')).toBe('2026-12-01');
    expect(startOfPeriod('2026-12-15', 'day')).toBe('2026-12-15');
  });
});

describe('chart and numbers', () => {
  const p = (start: string, sales: number) => ({
    start,
    orders: 1,
    deliveredSalesPaise: sales,
    commissionPaise: 0,
    refundsPaise: 0,
    netPaise: sales,
    deliveryFeesPaise: 0,
  });
  it('scales bars to the biggest period, and an empty chart has no height', () => {
    expect(bars([p('a', 100), p('b', 50), p('c', 0)]).map((b) => b.ratio)).toEqual([1, 0.5, 0]);
    expect(bars([p('a', 0), p('b', 0)]).map((b) => b.ratio)).toEqual([0, 0]);
    expect(bars([])).toEqual([]);
  });
  it('names periods', () => {
    expect(periodLabel('2026-11-28', 'day')).toBe('28 Nov');
    expect(periodLabel('2026-11-01', 'month')).toBe('Nov 2026');
  });
  it('writes rupees', () => {
    expect(formatRupees(123456)).toBe('₹1,234.56');
    expect(formatRupees(0)).toBe('₹0.00');
  });
});

describe('who sees money', () => {
  const owner = dashboardRights({ role: 'owner', permissions: [] });
  const manager = dashboardRights({
    role: 'staff',
    permissions: [...PHARMACY_ROLE_PERMISSIONS.manager],
  });
  const pharmacist = dashboardRights({
    role: 'staff',
    permissions: [...PHARMACY_ROLE_PERMISSIONS.pharmacist],
  });
  const nobody = dashboardRights({ role: 'staff', permissions: [] });
  it('owner and manager see revenue, a pharmacist and staff without permissions do not', () => {
    expect(owner.revenue).toBe(true);
    expect(manager.revenue).toBe(true);
    expect(pharmacist.revenue).toBe(false);
    expect(nobody.revenue).toBe(false);
  });
  it('the quick links follow the permissions', () => {
    expect(owner).toMatchObject({ orders: true, dispatch: true, products: true });
    expect(pharmacist).toMatchObject({ orders: true, dispatch: false, products: true });
    expect(nobody).toMatchObject({ orders: false, dispatch: false, products: false });
  });
});

describe('the mock revenue client', () => {
  const make = (o = {}) => createMockPharmacyRevenueClient({ delayMs: 0, ...o });
  it('answers in the shared shape with every day of the range', async () => {
    const r = await make().get('u', { from: '2026-11-01', to: '2026-11-30', granularity: 'day' });
    expect(PharmacyRevenueSchema.safeParse(r).success).toBe(true);
    expect(r.periods).toHaveLength(30);
    expect(r.periods.some((x) => x.orders === 0)).toBe(true); // a quiet day is a zero, not missing
    expect(r.periods.reduce((n, x) => n + x.deliveredSalesPaise, 0)).toBe(
      r.totals.deliveredSalesPaise,
    );
    expect(r.totals.netPaise).toBe(
      r.totals.deliveredSalesPaise - r.totals.commissionPaise - r.totals.refundsPaise,
    );
    expect(r.payableNowPaise).toBe(r.totals.netPaise);
    expect(r.topProducts.length).toBeLessThanOrEqual(10);
    expect(r.categories.reduce((n, c) => n + c.salesPaise, 0)).toBe(
      r.topProducts.length === 10 ? r.categories.reduce((n, c) => n + c.salesPaise, 0) : 0,
    );
  });
  it('is the same for the same day, and buckets weeks and months', async () => {
    const a = await make().get('u', { from: '2026-11-01', to: '2026-11-30', granularity: 'day' });
    const b = await make().get('u', { from: '2026-11-01', to: '2026-11-30', granularity: 'day' });
    expect(a).toEqual(b);
    const w = await make().get('u', { from: '2026-11-28', to: '2026-12-03', granularity: 'week' });
    expect(w.periods.map((x) => x.start)).toEqual(['2026-11-23', '2026-11-30']);
    const m = await make().get('u', { from: '2026-11-28', to: '2026-12-03', granularity: 'month' });
    expect(m.periods.map((x) => x.start)).toEqual(['2026-11-01', '2026-12-01']);
  });
  it('can be a shop with no sales', async () => {
    const r = await make({ empty: true }).get('u', {
      from: '2026-11-01',
      to: '2026-11-07',
      granularity: 'day',
    });
    expect(r.totals.orders).toBe(0);
    expect(r.periods).toHaveLength(7);
    expect(r.topProducts).toEqual([]);
    expect(r.ended.total).toBe(0);
  });
});
