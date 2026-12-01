import { describe, expect, it } from 'vitest';
import { areaForPath, areas, canOpenArea, isProviderKind, providerKinds } from './admin-config';

describe('admin navigation', () => {
  it('has a list screen for every provider type', () => {
    for (const kind of providerKinds) {
      expect(areas.some((a) => a.key === kind && a.href === '/admin/' + kind)).toBe(true);
    }
  });

  it('puts the team and registration requests after the dashboard', () => {
    expect(areas[0]?.key).toBe('dashboard');
    expect(areas[1]?.key).toBe('team');
    expect(areas[2]?.key).toBe('requests');
  });

  it('matches the longest path and the role that may open it (TM-06)', () => {
    expect(areaForPath('/admin')?.key).toBe('dashboard');
    expect(areaForPath('/admin/pharmacy-orders/abc')?.key).toBe('pharmacyOrders');
    expect(areaForPath('/admin/payments')?.key).toBe('payments');
    const payments = areas.find((item) => item.key === 'payments');
    expect(payments).toBeTruthy();
    expect(canOpenArea(payments!, ['verifier'])).toBe(false);
    expect(canOpenArea(payments!, ['finance'])).toBe(true);
  });

  it('recognises only the four provider types', () => {
    expect(isProviderKind('labs')).toBe(true);
    expect(isProviderKind('users')).toBe(false);
  });
});
