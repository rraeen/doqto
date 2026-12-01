import { Types } from 'mongoose';
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';

describe('zone queue (ZN-06, ZN-07)', () => {
  const now = new Date('2026-11-29T12:00:00.000Z');

  function service(rows: Record<string, unknown>[], visible?: string[]) {
    let filter: Record<string, unknown> = {};
    let sort: Record<string, unknown> = {};
    const orders = {
      find: (f: Record<string, unknown>) => {
        filter = f;
        const matched = f.unitId ? [] : rows;
        return {
          sort: (s: Record<string, unknown>) => {
            sort = s;
            return { limit: () => ({ exec: async () => matched }) };
          },
          skip: () => ({ limit: () => ({ exec: async () => matched }) }),
        };
      },
      countDocuments: () => ({ exec: async () => rows.length }),
    };
    const scope = visible
      ? { visibleUnitIds: async () => visible }
      : undefined;
    const svc = new PharmacyAdminOrdersService(
      orders as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      scope as never,
    );
    return { svc, read: () => ({ filter, sort }) };
  }

  const row = (ageMin: number, over: Record<string, unknown> = {}) => {
    const at = new Date(now.getTime() - ageMin * 60_000);
    return {
      number: 'PH-1',
      unitId: new Types.ObjectId('c'.repeat(24)),
      shop: { name: 'City Medicals', city: 'Lucknow' },
      address: { area: 'Hazratganj', pincode: '226001', line1: '12 Lake Road', phone: '+919876543210' },
      phone: '+919876543210',
      payment: { method: 'cod' },
      status: 'dispatched',
      createdAt: at,
      statusHistory: [{ status: 'dispatched', at }],
      ...over,
    };
  };

  it('lists dispatched orders oldest first, highlights anything waiting over 30 minutes, and hides the phone', async () => {
    const { svc, read } = service([row(31), row(10, { number: 'PH-2', payment: { method: 'online' } })]);
    const out = await svc.zoneQueue(undefined, now);
    expect(read().sort).toEqual({ createdAt: 1, _id: 1 });
    expect(read().filter).toEqual({ status: 'dispatched' });
    expect(out.items[0]).toMatchObject({
      orderNumber: 'PH-1',
      shopName: 'City Medicals',
      area: 'Hazratganj',
      pincode: '226001',
      ageMinutes: 31,
      payMode: 'cash',
      overdue: true,
    });
    expect(out.items[1]).toMatchObject({ orderNumber: 'PH-2', payMode: 'online', overdue: false, ageMinutes: 10 });
    expect(JSON.stringify(out)).not.toContain('9876543210');
    expect(JSON.stringify(out)).not.toContain('Lake');
  });

  it('a search outside the caller’s shops is an empty list (ZN-06)', async () => {
    const { svc, read } = service([row(5)], ['b'.repeat(24)]);
    const out = await svc.zoneQueue(
      {
        id: 'x',
        name: 'Sam',
        roles: ['support'],
        scope: { mode: 'scoped', zoneIds: ['a'.repeat(24)], shopUnitIds: [] },
      },
      now,
    );
    expect(out.items).toEqual([]);
    expect(read().filter).toMatchObject({ status: 'dispatched' });
    expect(read().filter.unitId).toBeDefined();
  });
});
