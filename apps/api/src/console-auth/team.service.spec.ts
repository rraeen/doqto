import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { TeamService } from './team.service';

const actorId = new Types.ObjectId().toHexString();
const zoneId = 'a'.repeat(24);
const scoped = { mode: 'scoped' as const, zoneIds: [zoneId], shopUnitIds: [] as string[] };
const allScope = { mode: 'all' as const, zoneIds: [] as string[], shopUnitIds: [] as string[] };

interface Row {
  _id: Types.ObjectId;
  [k: string]: unknown;
}

function matches(row: Row, filter: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(value as Record<string, unknown>[]).some((part) => matches(row, part))) return false;
      continue;
    }
    if (value && typeof value === 'object' && '$exists' in value) {
      const found = fieldAt(row, key);
      const exists = found !== undefined && found !== null;
      if ((value as { $exists: boolean }).$exists !== exists) return false;
      continue;
    }
    if (value && typeof value === 'object' && '$gt' in value) {
      if (!((row[key] as Date) > (value as { $gt: Date }).$gt)) return false;
      continue;
    }
    if (key === '_id') {
      const want = typeof value === 'string' ? value : (value as Types.ObjectId).toHexString();
      if (row._id.toHexString() !== want) return false;
      continue;
    }
    const leftId = asId(row[key]);
    const rightId = asId(value);
    if (leftId && rightId) {
      if (leftId !== rightId) return false;
      continue;
    }
    if (row[key] !== value) return false;
  }
  return true;
}

function fieldAt(row: Row, key: string): unknown {
  if (!key.includes('.')) return row[key];
  let cur: unknown = row;
  for (const part of key.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) ? cur[Number(part)] : (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function asId(value: unknown): string | null {
  if (typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)) return value;
  if (value && typeof value === 'object' && 'toHexString' in value) {
    return (value as Types.ObjectId).toHexString();
  }
  return null;
}

function query(rows: Row[], filter: Record<string, unknown>) {
  return { exec: async () => rows.filter((row) => matches(row, filter)) };
}

function setup() {
  const invites: Row[] = [];
  const accounts: Row[] = [];
  const orders: Row[] = [];
  const revoked: string[] = [];
  const events: string[] = [];
  const audits: unknown[] = [];
  const inviteModel = {
    create: async (doc: Record<string, unknown>) => {
      const pending = invites.some(
        (row) =>
          row.identifier === doc.identifier && row.usedAt === undefined && row.cancelledAt === undefined,
      );
      if (pending || invites.some((row) => row.tokenHash === doc.tokenHash)) {
        const err = new Error('dup') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      const row: Row = { ...doc, _id: new Types.ObjectId() };
      invites.push(row);
      return row;
    },
    findOne: (filter: Record<string, unknown>) => ({
      exec: async () => invites.find((row) => matches(row, filter)) ?? null,
    }),
    find: (filter: Record<string, unknown>) => query(invites, filter),
    updateOne: (filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $unset?: Record<string, ''> }) => ({
      exec: async () => {
        const row = invites.find((item) => matches(item, filter));
        if (!row) return { matchedCount: 0 };
        Object.assign(row, update.$set);
        for (const key of Object.keys(update.$unset ?? {})) delete row[key];
        return { matchedCount: 1 };
      },
    }),
  };
  const accountModel = {
    findOne: (filter: Record<string, unknown>) => ({
      exec: async () => accounts.find((row) => matches(row, filter)) ?? null,
    }),
    find: (filter: Record<string, unknown>) => query(accounts, filter),
    findById: (id: string) => ({
      exec: async () => accounts.find((row) => row._id.toHexString() === id) ?? null,
    }),
    create: async (doc: Record<string, unknown>) => {
      const row: Row = { ...doc, _id: new Types.ObjectId() };
      accounts.push(row);
      return row;
    },
    updateOne: (filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $unset?: Record<string, ''> }) => ({
      exec: async () => {
        const row = accounts.find((item) => matches(item, filter));
        if (!row) return { matchedCount: 0 };
        Object.assign(row, update.$set);
        for (const key of Object.keys(update.$unset ?? {})) delete row[key];
        if (update.$set?.status === 'suspended') events.push(`suspend:${row._id.toHexString()}`);
        return { matchedCount: 1 };
      },
    }),
  };
  const orderModel = {
    find: (filter: Record<string, unknown>) => ({
      exec: async () => orders.filter((row) => matches(row, filter)),
    }),
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $push?: { statusHistory?: unknown } },
    ) => ({
      exec: async () => {
        const row = orders.find((item) => matches(item, filter));
        if (!row) return null;
        Object.assign(row, update.$set);
        if (update.$push?.statusHistory) {
          (row.statusHistory as unknown[]).push(update.$push.statusHistory);
        }
        return row;
      },
    }),
  };
  const sessions = {
    revokeAll: async (accountId: string) => {
      events.push(`revoke:${accountId}`);
      revoked.push(accountId);
    },
  };
  const service = new TeamService(
    accountModel as never,
    inviteModel as never,
    { hash: async (password: string) => `hashed:${password}` } as never,
    { record: async (entry: unknown) => void audits.push(entry) } as never,
    orderModel as never,
    sessions as never,
  );
  return { service, invites, accounts, audits, orders, revoked, events };
}

function tokenFrom(acceptPath: string): string {
  return decodeURIComponent(acceptPath.split('token=')[1] ?? '');
}

const code = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: unknown) => e,
  )) as AppException | null;

const reason = (err: AppException | null) =>
  (err?.getResponse() as { details?: { reason?: string } } | undefined)?.details?.reason;

describe('TeamService invites (TM-02)', () => {
  it('accepts an invite once (TM-02)', async () => {
    const { service, accounts } = setup();
    const created = await service.invite(actorId, {
      identifier: 'a@doqto.test',
      roles: ['verifier'],
      scope: scoped,
    });
    const first = await service.accept({
      token: tokenFrom(created.acceptPath),
      name: 'Anita Rao',
      password: 'Correcthorse1',
    });
    expect(first.id).toHaveLength(24);
    expect(accounts).toHaveLength(1);
    const again = await code(
      service.accept({
        token: tokenFrom(created.acceptPath),
        name: 'Anita Rao',
        password: 'Correcthorse1',
      }),
    );
    expect(again?.getStatus()).toBe(409);
    expect(reason(again)).toBe('INVITE_USED');
    expect(accounts).toHaveLength(1);
  });

  it('rejects an invite older than 7 days (TM-02)', async () => {
    const { service, invites } = setup();
    const created = await service.invite(actorId, {
      identifier: 'a@doqto.test',
      roles: ['verifier'],
      scope: scoped,
    });
    invites[0]!.expiresAt = new Date(Date.now() - 1000);
    const err = await code(
      service.accept({
        token: tokenFrom(created.acceptPath),
        name: 'Anita Rao',
        password: 'Correcthorse1',
      }),
    );
    expect(err?.getStatus()).toBe(409);
    expect(reason(err)).toBe('INVITE_EXPIRED');
  });

  it('does not attach roles to an existing account (TM-02)', async () => {
    const { service, accounts } = setup();
    const existing: Row = {
      _id: new Types.ObjectId(),
      name: 'Shop Owner',
      email: 'a@doqto.test',
      passwordHash: 'already',
      status: 'active',
    };
    accounts.push(existing);
    const created = await service.invite(actorId, {
      identifier: 'A@Doqto.test',
      roles: ['verifier'],
      scope: scoped,
    });
    const err = await code(
      service.accept({
        token: tokenFrom(created.acceptPath),
        name: 'Anita Rao',
        password: 'Correcthorse1',
      }),
    );
    expect(err?.getStatus()).toBe(409);
    expect(reason(err)).toBe('IDENTIFIER_TAKEN');
    expect(existing.platformRoles).toBeUndefined();
    expect(accounts).toHaveLength(1);
  });

  it('gives the invite back when the account cannot be created (TM-02)', async () => {
    const { service, invites, accounts } = setup();
    const created = await service.invite(actorId, {
      identifier: 'a@doqto.test',
      roles: ['verifier'],
      scope: scoped,
    });
    const token = tokenFrom(created.acceptPath);
    const input = { token, name: 'Anita Rao', password: 'Correcthorse1' };
    const real = (service as unknown as { accounts: { create: unknown } }).accounts.create;
    (service as unknown as { accounts: { create: unknown } }).accounts.create = async () => {
      throw new Error('database down');
    };
    await expect(service.accept(input)).rejects.toThrow('database down');
    expect(invites[0]?.usedAt).toBeUndefined();
    expect(accounts).toHaveLength(0);
    // The same link still works once the problem is gone.
    (service as unknown as { accounts: { create: unknown } }).accounts.create = real;
    await service.accept(input);
    expect(accounts).toHaveLength(1);
    expect(invites[0]?.usedAt).toBeDefined();
  });

  it('stores a hash, never the token, and the audit has no phone (TM-02)', async () => {
    const { service, invites, audits } = setup();
    const created = await service.invite(actorId, {
      identifier: '+919876543210',
      roles: ['delivery'],
      scope: scoped,
    });
    const token = tokenFrom(created.acceptPath);
    expect(JSON.stringify(invites)).not.toContain(token);
    expect(invites[0]!.tokenHash).toEqual(expect.any(String));
    expect(JSON.stringify(audits)).not.toContain('+919876543210');
    expect(JSON.stringify(audits)).not.toContain(token);
  });
});

describe('TeamService role changes (TM-03)', () => {
  it('refuses to remove the last super admin (TM-03)', async () => {
    const { service, accounts } = setup();
    const onlyAdmin: Row = {
      _id: new Types.ObjectId(),
      name: 'Boss',
      status: 'active',
      platformRole: 'admin',
    };
    accounts.push(onlyAdmin);
    const err = await code(
      service.update(actorId, onlyAdmin._id.toHexString(), { roles: ['verifier'], scope: allScope }),
    );
    expect(err?.getStatus()).toBe(409);
    expect(reason(err)).toBe('LAST_SUPER_ADMIN');
    expect(onlyAdmin.platformRole).toBe('admin');
    expect(onlyAdmin.platformRoles).toBeUndefined();
  });

  it('writes before and after, and clears the legacy admin flag (TM-03)', async () => {
    const { service, accounts, audits } = setup();
    accounts.push({
      _id: new Types.ObjectId(),
      name: 'Other',
      status: 'active',
      platformRoles: ['super_admin'],
    });
    const edited: Row = {
      _id: new Types.ObjectId(),
      name: 'Anita',
      status: 'active',
      phone: '+919876543210',
      platformRole: 'admin',
    };
    accounts.push(edited);
    await service.update(actorId, edited._id.toHexString(), { roles: ['verifier'], scope: scoped });
    const audit = audits[0] as { before: unknown; after: unknown };
    expect(audit.before).toEqual({ roles: ['super_admin'], scope: allScope });
    expect(audit.after).toEqual({ roles: ['verifier'], scope: scoped });
    expect(edited.platformRole).toBeUndefined();
    expect(JSON.stringify(audits)).not.toContain('+919876543210');
  });
});

describe('TeamService disable (TM-04)', () => {
  const phone = '+919876543210';

  function offboard(input: {
    orderStatus?: string;
    accountStatus?: string;
    roles?: string[];
    legacyRole?: string;
    withOrder?: boolean;
    others?: Row[];
  }) {
    const { service, accounts, audits, orders, revoked, events } = setup();
    const riderId = new Types.ObjectId().toHexString();
    const account: Row = {
      _id: new Types.ObjectId(riderId),
      name: 'Anita Rao',
      status: input.accountStatus ?? 'active',
      phone,
      platformRoles: input.roles ?? ['delivery'],
      ...(input.legacyRole ? { platformRole: input.legacyRole } : {}),
    };
    accounts.push(account, ...(input.others ?? []));
    const orderId = new Types.ObjectId().toHexString();
    const order: Row = {
      _id: new Types.ObjectId(orderId),
      number: 'PH-20261129-0001',
      status: input.orderStatus ?? 'out_for_delivery',
      deliveryStaffId: new Types.ObjectId(riderId),
      phone,
      statusHistory: [] as unknown[],
    };
    if (input.withOrder !== false) orders.push(order);
    return { service, accounts, audits, account, order, riderId, orderId, revoked, events };
  }

  it('refuses to disable while an order is out for delivery (TM-04)', async () => {
    const { service, account, order, riderId, orderId, revoked } = offboard({});
    await expect(service.disable(actorId, riderId, {})).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { reason: 'OPEN_DELIVERIES', orders: [{ id: orderId, number: 'PH-20261129-0001' }] },
    });
    expect(account.status).toBe('active');
    expect(String(order.deliveryStaffId)).toBe(riderId);
    expect(revoked).toEqual([]);
  });

  it('does not treat a delivered order as open work (TM-04)', async () => {
    const { service, account, riderId } = offboard({ orderStatus: 'delivered' });
    const member = await service.disable(actorId, riderId, {});
    expect(member.status).toBe('suspended');
    expect(account.name).toBe('Anita Rao');
    expect(account.platformRoles).toEqual(['delivery']);
  });

  it('returns every open order to the queue, then disables (TM-04)', async () => {
    const { service, account, order, riderId, audits, revoked, events } = offboard({});
    const member = await service.disable(actorId, riderId, { release: true });
    expect(member.status).toBe('suspended');
    expect(account.status).toBe('suspended');
    expect(order.status).toBe('dispatched');
    expect(order.deliveryStaffId).toBeNull();
    expect(order.statusHistory).toEqual([
      expect.objectContaining({
        status: 'dispatched',
        actor: 'doqto_delivery',
        note: 'Returned to the queue',
      }),
    ]);
    expect(JSON.stringify(audits)).not.toContain(phone);
    expect(events).toEqual([`suspend:${riderId}`, `revoke:${riderId}`]);
    expect(revoked).toEqual([riderId]);
  });

  it('re-assigns only to an active delivery person (TM-04)', async () => {
    const verifierId = new Types.ObjectId().toHexString();
    const otherRiderId = new Types.ObjectId().toHexString();
    const { service, account, order, riderId } = offboard({
      others: [
        {
          _id: new Types.ObjectId(verifierId),
          name: 'Vera',
          status: 'active',
          platformRoles: ['verifier'],
        },
        {
          _id: new Types.ObjectId(otherRiderId),
          name: 'Ravi',
          status: 'active',
          platformRoles: ['delivery'],
        },
      ],
    });
    await expect(service.disable(actorId, riderId, { reassignTo: verifierId })).rejects.toMatchObject({
      details: { reason: 'NOT_A_DELIVERY_PERSON' },
    });
    expect(account.status).toBe('active');
    const moved = await service.disable(actorId, riderId, { reassignTo: otherRiderId });
    expect(moved.status).toBe('suspended');
    expect(String(order.deliveryStaffId)).toBe(otherRiderId);
    expect(order.status).toBe('out_for_delivery');
  });

  it('refuses the last active super admin (TM-04)', async () => {
    const onlyAdminId = new Types.ObjectId().toHexString();
    const onlyAdmin: Row = {
      _id: new Types.ObjectId(onlyAdminId),
      name: 'Boss',
      status: 'active',
      platformRole: 'admin',
    };
    const { service, accounts } = setup();
    accounts.push(onlyAdmin, {
      _id: new Types.ObjectId(),
      name: 'Former',
      status: 'suspended',
      platformRoles: ['super_admin'],
    });
    await expect(service.disable(actorId, onlyAdminId, {})).rejects.toMatchObject({
      details: { reason: 'LAST_SUPER_ADMIN' },
    });
    expect(onlyAdmin.status).toBe('active');
    expect(onlyAdmin.platformRole).toBe('admin');
  });

  it('refuses to re-assign the orders to the person being disabled (TM-04)', async () => {
    const { service, account, riderId } = offboard({});
    await expect(service.disable(actorId, riderId, { reassignTo: riderId })).rejects.toMatchObject({
      details: { reason: 'SAME_PERSON' },
    });
    expect(account.status).toBe('active');
  });

  it('leaves an already disabled account unchanged (TM-04)', async () => {
    const { service, account, riderId, revoked } = offboard({
      accountStatus: 'suspended',
      withOrder: false,
    });
    await expect(service.disable(actorId, riderId, {})).rejects.toMatchObject({
      details: { reason: 'ALREADY_DISABLED' },
    });
    expect(account.status).toBe('suspended');
    expect(account.name).toBe('Anita Rao');
    expect(revoked).toEqual([]);
  });

  it('refuses a move when nothing is out for delivery (TM-04)', async () => {
    const { service, account, riderId } = offboard({ orderStatus: 'delivered' });
    await expect(service.disable(actorId, riderId, { release: true })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    expect(account.status).toBe('active');
  });
});

describe('TeamService who can do what (TM-05)', () => {
  const zoneA = zoneId;
  const zoneB = 'b'.repeat(24);
  const signedIn = new Date('2026-11-29T08:00:00.000Z');

  function people() {
    const { service, accounts } = setup();
    const superId = new Types.ObjectId().toHexString();
    const financeId = new Types.ObjectId().toHexString();
    const verifierId = new Types.ObjectId().toHexString();
    const inZoneId = new Types.ObjectId().toHexString();
    const otherZoneId = new Types.ObjectId().toHexString();
    const suspendedFinanceId = new Types.ObjectId().toHexString();
    const allAreasId = new Types.ObjectId().toHexString();
    accounts.push(
      { _id: new Types.ObjectId(superId), name: 'Boss', status: 'active', platformRole: 'admin' },
      {
        _id: new Types.ObjectId(financeId),
        name: 'Fiona',
        status: 'active',
        platformRoles: ['finance'],
        lastLoginAt: signedIn,
        platformScope: { mode: 'all', zoneIds: [], shopUnitIds: [] },
      },
      {
        _id: new Types.ObjectId(verifierId),
        name: 'Vera',
        status: 'active',
        platformRoles: ['verifier'],
        platformScope: { mode: 'scoped', zoneIds: [zoneA], shopUnitIds: [] },
      },
      {
        _id: new Types.ObjectId(inZoneId),
        name: 'In zone',
        status: 'active',
        platformRoles: ['support'],
        platformScope: { mode: 'scoped', zoneIds: [zoneA], shopUnitIds: [] },
      },
      {
        _id: new Types.ObjectId(otherZoneId),
        name: 'Other zone',
        status: 'active',
        platformRoles: ['support'],
        platformScope: { mode: 'scoped', zoneIds: [zoneB], shopUnitIds: [] },
      },
      {
        _id: new Types.ObjectId(allAreasId),
        name: 'Everywhere',
        status: 'active',
        platformRoles: ['dispatcher'],
        platformScope: { mode: 'all', zoneIds: [], shopUnitIds: [] },
      },
      {
        _id: new Types.ObjectId(suspendedFinanceId),
        name: 'Former finance',
        status: 'suspended',
        platformRoles: ['finance'],
      },
    );
    return { service, superId, financeId, verifierId, inZoneId, otherZoneId, allAreasId, suspendedFinanceId };
  }

  it('answers who can see payments (TM-05)', async () => {
    const { service, financeId, superId } = people();
    const list = await service.list({ permission: 'payments.read' });
    expect(list.members.map((m) => m.id).sort()).toEqual([financeId, superId].sort());
    expect(list.members.find((m) => m.id === financeId)?.lastLoginAt).toBe('2026-11-29T08:00:00.000Z');
  });

  it('filters by zone and does not treat another zone as a match (TM-05)', async () => {
    const { service, superId, inZoneId, otherZoneId, allAreasId } = people();
    const list = await service.list({ zoneId: zoneA });
    expect(list.members.map((m) => m.id)).toEqual(expect.arrayContaining([superId, inZoneId, allAreasId]));
    expect(list.members.map((m) => m.id)).not.toContain(otherZoneId);
  });

  it('leaves a suspended finance person out of the permission filter (TM-05)', async () => {
    const { service, suspendedFinanceId } = people();
    const list = await service.list({ permission: 'payments.read' });
    expect(list.members.map((m) => m.id)).not.toContain(suspendedFinanceId);
    const everyone = await service.list({});
    expect(everyone.members.map((m) => m.id)).toContain(suspendedFinanceId);
  });

  it('ands a role with a permission the role does not have (TM-05)', async () => {
    const { service } = people();
    const list = await service.list({ role: 'verifier', permission: 'payments.read' });
    expect(list.members).toEqual([]);
  });

  it('rejects an unknown team query key (TM-05)', async () => {
    const { service } = people();
    await expect(service.list({ extra: '1' })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
  });
});
