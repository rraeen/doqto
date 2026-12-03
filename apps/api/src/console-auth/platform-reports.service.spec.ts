import { PlatformReportsService } from './platform-reports.service';

describe('PlatformReportsService (AN-01)', () => {
  it('returns day totals and no patient name or order id (AN-01)', async () => {
    const id = 'a'.repeat(24);
    const source = [
      {
        _id: id,
        createdAt: new Date('2026-11-28T04:00:00.000Z'),
        status: 'delivered',
        bill: { totalPaise: 7000 },
        deliveredAt: new Date('2026-11-28T06:00:00.000Z'),
        phone: '+919876543210',
        address: { line1: '12 Lake Road', name: 'Asha Rao' },
        statusHistory: [
          { status: 'placed', at: new Date('2026-11-28T04:00:00.000Z') },
          { status: 'accepted', at: new Date('2026-11-28T04:30:00.000Z') },
          { status: 'dispatched', at: new Date('2026-11-28T05:00:00.000Z') },
          { status: 'delivered', at: new Date('2026-11-28T06:00:00.000Z') },
        ],
      },
    ];
    const orders = {
      find: () => ({
        select: () => ({ lean: () => ({ exec: async () => source }) }),
      }),
    };
    const out = await new PlatformReportsService(orders as never).totals();
    expect(out).toEqual({
      items: [
        {
          day: '2026-11-28',
          orderCount: 1,
          revenuePaise: 7000,
          averageDeliveryMinutes: 60,
          averageApprovalMinutes: 30,
        },
      ],
    });
    const text = JSON.stringify(out);
    expect(text).not.toContain('Asha');
    expect(text).not.toContain('Lake');
    expect(text).not.toContain('9876543210');
    expect(text).not.toContain(id);
  });

  it('returns one row per zone and no phone or order id (AN-02)', async () => {
    const zoneA = 'a'.repeat(24);
    const zoneB = 'b'.repeat(24);
    const unitA = 'c'.repeat(24);
    const unitB = 'd'.repeat(24);
    const orders = {
      find: () => ({
        select: () => ({
          lean: () => ({
            exec: async () => [
              {
                unitId: unitA,
                createdAt: new Date('2026-11-28T04:00:00.000Z'),
                status: 'delivered',
                bill: { totalPaise: 1000 },
                phone: '+919876543210',
                deliveredAt: new Date('2026-11-28T05:00:00.000Z'),
                statusHistory: [
                  { status: 'placed', at: new Date('2026-11-28T04:00:00.000Z') },
                  { status: 'accepted', at: new Date('2026-11-28T04:10:00.000Z') },
                  { status: 'dispatched', at: new Date('2026-11-28T04:20:00.000Z') },
                ],
              },
              {
                unitId: unitB,
                createdAt: new Date('2026-11-28T04:00:00.000Z'),
                status: 'delivered',
                bill: { totalPaise: 2000 },
                deliveredAt: new Date('2026-11-28T06:00:00.000Z'),
                statusHistory: [
                  { status: 'placed', at: new Date('2026-11-28T04:00:00.000Z') },
                  { status: 'accepted', at: new Date('2026-11-28T04:40:00.000Z') },
                  { status: 'dispatched', at: new Date('2026-11-28T04:00:00.000Z') },
                ],
              },
            ],
          }),
        }),
      }),
    };
    const shops = {
      find: () => ({
        select: () => ({
          lean: () => ({
            exec: async () => [
              { unitId: unitA, zoneId: zoneA },
              { unitId: unitB, zoneId: zoneB },
            ],
          }),
        }),
      }),
    };
    const zones = {
      find: () => ({
        select: () => ({
          lean: () => ({
            exec: async () => [
              { _id: zoneA, name: 'North' },
              { _id: zoneB, name: 'South' },
            ],
          }),
        }),
      }),
    };
    const out = await new PlatformReportsService(orders as never, shops as never, zones as never).byZone();
    expect(out.items.map((row) => row.zoneName)).toEqual(['North', 'South']);
    expect(out.items[0]).toMatchObject({
      orderCount: 1,
      revenuePaise: 1000,
      averageDeliveryMinutes: 40,
      averageApprovalMinutes: 10,
    });
    expect(out.items[1]).toMatchObject({
      orderCount: 1,
      revenuePaise: 2000,
      averageDeliveryMinutes: 120,
      averageApprovalMinutes: 40,
    });
    const text = JSON.stringify(out);
    expect(text).not.toContain('9876543210');
    expect(text).not.toContain(unitA);
  });
});

describe('day totals for a person limited to zones (AD-08)', () => {
  const order = (unitId: string, totalPaise: number) => ({
    unitId,
    createdAt: new Date('2026-11-28T04:00:00.000Z'),
    status: 'delivered',
    bill: { totalPaise },
  });
  const source = [order('mine', 100), order('theirs', 900)];
  const orders = {
    find: () => ({ select: () => ({ lean: () => ({ exec: async () => source }) }) }),
  };
  const scope = { visibleUnitIds: async () => ['mine'] };
  const service = new PlatformReportsService(
    orders as never,
    undefined,
    undefined,
    scope as never,
  );

  it('counts only the orders of their shops', async () => {
    const viewer = {
      id: 'v',
      name: 'v',
      roles: ['support'],
      scope: { mode: 'scoped' as const, zoneIds: ['z'], shopUnitIds: [] },
    };
    const out = await service.totals(viewer);
    expect(out.items).toMatchObject([{ orderCount: 1, revenuePaise: 100 }]);
  });

  it('counts every order for someone who is not limited', async () => {
    const out = await service.totals({ id: 'v', name: 'v', roles: ['super_admin'] });
    expect(out.items).toMatchObject([{ orderCount: 2, revenuePaise: 1000 }]);
  });
});
