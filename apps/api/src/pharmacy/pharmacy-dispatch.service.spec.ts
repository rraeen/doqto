import { Types } from 'mongoose';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { PharmacyDispatchService } from './pharmacy-dispatch.service';

const zone = 'a'.repeat(24);
const dispatcher: PlatformUser = { id: new Types.ObjectId().toHexString(), name: 'Dispatch Lead' };
const riderId = new Types.ObjectId();
const otherId = new Types.ObjectId();

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toHexString' in value) {
    return (value as { toHexString: () => string }).toHexString();
  }
  return String(value ?? '');
}

function getPath(doc: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((cur, key) => {
    if (cur && typeof cur === 'object') return (cur as Record<string, unknown>)[key];
    return undefined;
  }, doc);
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as Record<string, unknown>[]).some((part) => matches(doc, part))) return false;
      continue;
    }
    const value = key.includes('.') ? getPath(doc, key) : doc[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !Array.isArray(expected) &&
      !('toHexString' in expected)
    ) {
      const op = expected as { $in?: unknown[]; $gte?: Date; $lt?: Date };
      if (op.$in && !op.$in.some((item) => idOf(item) === idOf(value))) return false;
      if (op.$gte && (!(value instanceof Date) || value < op.$gte)) return false;
      if (op.$lt && (!(value instanceof Date) || !(value < op.$lt))) return false;
      continue;
    }
    if (expected === null) {
      if (value != null) return false;
      continue;
    }
    if (Array.isArray(value)) {
      if (!value.map(idOf).includes(idOf(expected))) return false;
      continue;
    }
    if (idOf(value) !== idOf(expected)) return false;
  }
  return true;
}

function memory() {
  const orders: Record<string, unknown>[] = [];
  const accounts: Record<string, unknown>[] = [];
  const shops: Record<string, unknown>[] = [];
  const zones: Record<string, unknown>[] = [];
  const configs: Record<string, unknown>[] = [];
  const sent: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const exec = <T>(value: T) => ({ exec: async () => value });
  const orderModel = {
    find: (filter: Record<string, unknown> = {}) => ({
      select: () => exec(orders.filter((o) => matches(o, filter))),
      exec: async () => orders.filter((o) => matches(o, filter)),
    }),
    findOne: (filter: Record<string, unknown>) => exec(orders.find((o) => matches(o, filter)) ?? null),
    findById: (id: unknown) => exec(orders.find((o) => idOf(o['_id']) === idOf(id)) ?? null),
    findOneAndUpdate: (filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $push?: Record<string, unknown> }) => {
      const row = orders.find((o) => matches(o, filter));
      if (!row) return exec(null);
      Object.assign(row, update.$set);
      if (update.$push) {
        for (const [key, value] of Object.entries(update.$push)) {
          const list = (row[key] as unknown[]) ?? [];
          list.push(value);
          row[key] = list;
        }
      }
      return exec(row);
    },
    updateOne: () => exec({ modifiedCount: 1 }),
  };
  const service = new PharmacyDispatchService(
    orderModel as never,
    {
      find: (filter: Record<string, unknown>) => ({
        select: () => exec(accounts.filter((a) => matches(a, filter))),
        exec: async () => accounts.filter((a) => matches(a, filter)),
      }),
      findById: (id: unknown) => exec(accounts.find((a) => idOf(a['_id']) === idOf(id)) ?? null),
    } as never,
    { findOne: (filter: Record<string, unknown>) => ({ select: () => exec(shops.find((s) => matches(s, filter)) ?? null) }) } as never,
    { findOne: (filter: Record<string, unknown>) => ({ select: () => exec(zones.find((z) => matches(z, filter)) ?? null) }) } as never,
    {
      findOne: (filter: Record<string, unknown>) => exec(configs.find((c) => matches(c, filter)) ?? null),
      updateOne: async (_f: unknown, update: { $set: Record<string, unknown> }) => {
        const row = configs.find((c) => c['key'] === 'delivery_dispatch') ?? { key: 'delivery_dispatch' };
        Object.assign(row, update.$set);
        if (!configs.includes(row)) configs.push(row);
      },
    } as never,
    {
      moveTo: async (order: Record<string, unknown>, to: string, _actor: string, opts: { set?: Record<string, unknown> } = {}) => {
        order['status'] = to;
        Object.assign(order, opts.set);
        return order;
      },
    } as never,
    { record: async (row: Record<string, unknown>) => void audits.push(row) } as never,
    { send: async (message: Record<string, unknown>) => void sent.push(message) } as never,
  );
  return { orders, accounts, shops, zones, configs, sent, audits, service };
}

function rider(id: Types.ObjectId, name: string, zoneIds: string[]) {
  return {
    _id: id,
    name,
    status: 'active',
    email: `${name}@example.com`,
    language: 'en',
    platformRoles: ['delivery'],
    platformScope: { mode: 'scoped', zoneIds, shopUnitIds: [] },
  };
}

function order(number: string, unitId: Types.ObjectId, area: string): Record<string, any> {
  return {
    _id: new Types.ObjectId(),
    number,
    unitId,
    status: 'dispatched',
    phone: '+919876543210',
    shop: { name: 'City Medicals', phone: '+919800000000', city: 'Lucknow' },
    address: { area, pincode: area === 'Hazratganj' ? '226001' : '226024', line1: '12 Road', city: 'Lucknow' },
    assigneeAccountId: null,
    assigneeName: null,
    assignmentHistory: [],
    cod: { cashStatus: 'pending', amountDuePaise: 5000 },
    deliveryStaffId: null,
    deliveredByName: null,
    otpLockedAt: null,
  };
}

describe('pharmacy dispatch (DP-01 to DP-04, DL-04, DL-07, DL-08)', () => {
  it('offers only the delivery people in the order zone, with their open orders (DP-01)', async () => {
    const t = memory();
    const unit = new Types.ObjectId();
    t.shops.push({ unitId: unit, zoneId: zone, pincode: '226001' });
    t.accounts.push(rider(riderId, 'Ravi', [zone]), rider(otherId, 'Other', ['b'.repeat(24)]));
    const row = order('PH-1', unit, 'Hazratganj');
    row.assigneeAccountId = riderId;
    t.orders.push(row);
    const list = await t.service.riders({ orderNumber: 'PH-1' });
    expect(list.runSize).toBe(8);
    expect(list.items).toEqual([{ accountId: riderId.toHexString(), name: 'Ravi', openOrders: 1 }]);
  });

  it('assigns, records who and when, and notifies that person (DP-01)', async () => {
    const t = memory();
    const unit = new Types.ObjectId();
    t.shops.push({ unitId: unit, zoneId: zone, pincode: '226001' });
    t.accounts.push(rider(riderId, 'Ravi Kumar', [zone]));
    t.orders.push(order('PH-1', unit, 'Hazratganj'));
    const res = await t.service.assign(dispatcher, { orderNumbers: ['PH-1'], accountId: riderId.toHexString() });
    expect(res.items[0]).toMatchObject({ orderNumber: 'PH-1', assigneeName: 'Ravi Kumar' });
    expect(res.items[0]!.assignments[0]).toMatchObject({
      action: 'assigned',
      byAccountId: dispatcher.id,
      name: 'Ravi Kumar',
    });
    expect(t.sent[0]).toMatchObject({ to: 'Ravi Kumar@example.com', templateKey: 'pharmacy_delivery_assigned' });
  });

  it('refuses a run from two zones and a run over the setting (DP-02)', async () => {
    const t = memory();
    const unitA = new Types.ObjectId();
    const unitB = new Types.ObjectId();
    t.shops.push(
      { unitId: unitA, zoneId: zone, pincode: '226001' },
      { unitId: unitB, zoneId: 'b'.repeat(24), pincode: '226024' },
    );
    t.accounts.push(rider(riderId, 'Ravi', [zone]));
    t.orders.push(order('PH-1', unitA, 'Hazratganj'), order('PH-2', unitB, 'Aliganj'));
    await expect(
      t.service.assign(dispatcher, { orderNumbers: ['PH-1', 'PH-2'], accountId: riderId.toHexString() }),
    ).rejects.toMatchObject({ status: 409, details: { reason: 'different_zones' } });
    t.configs.push({ key: 'delivery_dispatch', runSize: 1, claimEnabled: false });
    t.orders.splice(1, 1);
    await expect(
      t.service.assign(dispatcher, {
        orderNumbers: ['PH-1', 'PH-1'],
        accountId: riderId.toHexString(),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('reassign needs a reason, and the first person loses the order at once (DP-03)', async () => {
    const t = memory();
    const unit = new Types.ObjectId();
    t.shops.push({ unitId: unit, zoneId: zone, pincode: '226001' });
    t.accounts.push(rider(riderId, 'Ravi', [zone]), rider(otherId, 'Meena', [zone]));
    const row = order('PH-1', unit, 'Hazratganj');
    row.assigneeAccountId = riderId;
    row.assigneeName = 'Ravi';
    row.assignmentHistory = [];
    t.orders.push(row);
    await expect(
      t.service.assign(dispatcher, { orderNumbers: ['PH-1'], accountId: otherId.toHexString() }),
    ).rejects.toMatchObject({ status: 400 });
    const moved = await t.service.assign(dispatcher, {
      orderNumbers: ['PH-1'],
      accountId: otherId.toHexString(),
      reason: 'Ravi is unwell',
    });
    expect(moved.items[0]!.assignments.map((a) => a.action)).toContain('reassigned');
    const released = await t.service.release(dispatcher, { orderNumber: 'PH-1', reason: 'Back to the queue' });
    expect(released.items[0]!.assignments.at(-1)).toMatchObject({ action: 'released', reason: 'Back to the queue' });
    const mine = await t.service.mine({ id: riderId.toHexString(), name: 'Ravi' });
    expect(mine.items).toEqual([]);
  });

  it('lets one rider claim when claiming is on, and tells the other it was taken (DP-04)', async () => {
    const t = memory();
    const unit = new Types.ObjectId();
    t.shops.push({ unitId: unit, zoneId: zone, pincode: '226001' });
    t.accounts.push(rider(riderId, 'Ravi', [zone]), rider(otherId, 'Meena', [zone]));
    t.orders.push(order('PH-1', unit, 'Hazratganj'));
    const ravi = { id: riderId.toHexString(), name: 'Ravi' };
    await expect(t.service.claim(ravi, { orderNumber: 'PH-1' })).rejects.toMatchObject({ status: 409 });
    t.configs.push({ key: 'delivery_dispatch', runSize: 8, claimEnabled: true });
    const won = await t.service.claim(ravi, { orderNumber: 'PH-1' });
    expect(won.items[0]!.assignments[0]!.action).toBe('claimed');
    await expect(
      t.service.claim({ id: otherId.toHexString(), name: 'Meena' }, { orderNumber: 'PH-1' }),
    ).rejects.toMatchObject({ status: 409, details: { reason: 'already_taken' } });
  });

  it('lists only my orders by area, and a failed delivery returns to the queue with the cash unchanged (DL-04, DL-07)', async () => {
    const t = memory();
    const unit = new Types.ObjectId();
    const row = order('PH-2', unit, 'Aliganj');
    const first = order('PH-1', unit, 'Hazratganj');
    for (const item of [row, first]) {
      item.assigneeAccountId = riderId;
      item.status = 'out_for_delivery';
    }
    t.orders.push(row, first);
    const mine = await t.service.mine({ id: riderId.toHexString(), name: 'Ravi' });
    expect(mine.items.map((i) => i.number)).toEqual(['PH-2', 'PH-1']);
    expect(mine.items[1]).toMatchObject({
      shopName: 'City Medicals',
      shopPhone: '+919800000000',
      area: 'Hazratganj',
      pincode: '226001',
      cashToCollectPaise: 5000,
    });
    const failed = await t.service.fail({ id: riderId.toHexString(), name: 'Ravi' }, first['_id'] as never, {
      reason: 'nobody_home',
    });
    expect(failed.items[0]!.assigneeName).toBeNull();
    expect(first.status).toBe('dispatched');
    expect(first.cod).toMatchObject({ cashStatus: 'pending', amountDuePaise: 5000 });
    expect(first.deliveryFailReason).toBe('nobody_home');
  });

  it('clears the cash still with me when the deposit is recorded (DL-08)', async () => {
    const t = memory();
    const row = order('PH-1', new Types.ObjectId(), 'Hazratganj');
    row.status = 'delivered';
    row.deliveryStaffId = riderId;
    row.deliveredAt = new Date('2026-11-28T06:00:00.000Z');
    row.cod = {
      cashStatus: 'collected',
      amountDuePaise: 5000,
      cashCollectedPaise: 5000,
      collectedBy: riderId,
    };
    t.orders.push(row);
    const before = await t.service.myDay({ id: riderId.toHexString(), name: 'Ravi' }, new Date('2026-11-28T08:00:00.000Z'));
    expect(before).toMatchObject({ delivered: 1, cashCollectedPaise: 5000, cashWithMePaise: 5000 });
    row.cod.cashStatus = 'deposited';
    const after = await t.service.myDay({ id: riderId.toHexString(), name: 'Ravi' }, new Date('2026-11-28T08:00:00.000Z'));
    expect(after.cashWithMePaise).toBe(0);
  });

  it('keeps the patient phone for 2 hours after delivery, then only the area and PIN (SC-04)', async () => {
    const t = memory();
    const fresh = order('PH-1', new Types.ObjectId(), 'Hazratganj');
    const stale = order('PH-2', new Types.ObjectId(), 'Aliganj');
    const moved = order('PH-3', new Types.ObjectId(), 'Gomti');
    const now = new Date('2026-11-28T10:00:00.000Z');
    for (const item of [fresh, stale]) {
      item.status = 'delivered';
      item.deliveryStaffId = riderId;
      item.assigneeAccountId = riderId;
    }
    fresh.deliveredAt = new Date(now.getTime() - 60 * 60 * 1000);
    stale.deliveredAt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    moved.status = 'out_for_delivery';
    moved.assigneeAccountId = otherId;
    moved.deliveryStaffId = otherId;
    t.orders.push(fresh, stale, moved);
    const rider = { id: riderId.toHexString(), name: 'Ravi' };
    const mine = await t.service.mine(rider, now);
    expect(mine.items.map((item) => item.number)).toEqual(['PH-2', 'PH-1']);
    expect(mine.items.find((item) => item.number === 'PH-1')).toMatchObject({
      patientPhone: '+919876543210',
      addressLine: '12 Road, Lucknow',
    });
    expect(mine.items.find((item) => item.number === 'PH-2')).toMatchObject({
      area: 'Aliganj',
      pincode: '226024',
      patientPhone: null,
      addressLine: null,
    });
    t.configs.push({ key: 'admin_security', piiWindowHours: 1 });
    fresh.deliveredAt = new Date(now.getTime() - 70 * 60 * 1000);
    const tighter = await t.service.mine(rider, now);
    expect(tighter.items.find((item) => item.number === 'PH-1')?.patientPhone).toBeNull();
  });
});

describe('dispatch follows the dispatcher’s shops (ZN-06, DP-01 to DP-03)', () => {
  const mineUnit = new Types.ObjectId();
  const otherUnit = new Types.ObjectId();
  const limited: PlatformUser = {
    id: new Types.ObjectId().toHexString(),
    name: 'Zone Lead',
    roles: ['support'],
    scope: { mode: 'scoped', zoneIds: [zone], shopUnitIds: [] },
  };

  function limitedTo(t: ReturnType<typeof memory>, visible: string[] | undefined) {
    // The scope service is the last optional constructor argument; set it as Nest would inject it.
    (t.service as unknown as { scope?: unknown }).scope = visible
      ? { visibleUnitIds: async () => visible }
      : undefined;
    t.shops.push(
      { unitId: mineUnit, zoneId: zone, pincode: '226001' },
      { unitId: otherUnit, zoneId: zone, pincode: '226001' },
    );
    t.accounts.push(rider(riderId, 'Ravi', [zone]));
    t.orders.push(order('PH-1', mineUnit, 'Hazratganj'), order('PH-2', otherUnit, 'Hazratganj'));
  }

  it('cannot see riders for, assign, or release an order outside their shops', async () => {
    const t = memory();
    limitedTo(t, [mineUnit.toHexString()]);
    await expect(t.service.riders({ orderNumber: 'PH-2' }, limited)).rejects.toMatchObject({ status: 404 });
    await expect(
      t.service.assign(limited, { orderNumbers: ['PH-2'], accountId: riderId.toHexString() }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      t.service.release(limited, { orderNumber: 'PH-2', reason: 'Wrong rider for this run' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(t.orders.find((o) => o['number'] === 'PH-2')?.['assigneeAccountId']).toBeNull();
    expect(t.audits).toHaveLength(0);
  });

  it('can still assign an order inside their shops', async () => {
    const t = memory();
    limitedTo(t, [mineUnit.toHexString()]);
    const res = await t.service.assign(limited, { orderNumbers: ['PH-1'], accountId: riderId.toHexString() });
    expect(res.items[0]).toMatchObject({ orderNumber: 'PH-1', assigneeName: 'Ravi' });
  });

  it('a limited dispatcher with no scope service is refused, never widened to everything', async () => {
    const t = memory();
    limitedTo(t, undefined);
    await expect(
      t.service.assign(limited, { orderNumbers: ['PH-1'], accountId: riderId.toHexString() }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('a super admin is not limited', async () => {
    const t = memory();
    limitedTo(t, [mineUnit.toHexString()]);
    const everyone: PlatformUser = { id: dispatcher.id, name: 'Root', roles: ['super_admin'] };
    const res = await t.service.assign(everyone, { orderNumbers: ['PH-2'], accountId: riderId.toHexString() });
    expect(res.items[0]).toMatchObject({ orderNumber: 'PH-2' });
  });
});
