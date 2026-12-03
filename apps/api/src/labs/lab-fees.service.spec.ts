import { AdminLabFeeListSchema, LabFeeStatementSchema } from '@doqto/shared';
import { Types } from 'mongoose';
import { LabFeesService } from './lab-fees.service';

type Row = Record<string, any>;

const same = (a: unknown, b: unknown) => String(a) === String(b);
function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, want]) => {
    if (want && typeof want === 'object' && !(want instanceof Types.ObjectId)) {
      if ('$in' in want) return (want.$in as unknown[]).some((v) => same(v, row[key]));
      if ('$lt' in want) return row[key] < want.$lt;
      if ('$gte' in want) return row[key] >= want.$gte;
    }
    return same(row[key], want);
  });
}

/** Just enough of a Mongoose model for the fee service. */
function table(rows: Row[] = []) {
  const query = <T>(value: () => T) => {
    const q = { sort: () => q, limit: () => q, exec: async () => value() };
    return q;
  };
  return {
    rows,
    find: (f: Row = {}) => query(() => rows.filter((r) => matches(r, f))),
    findOne: (f: Row) => query(() => rows.find((r) => matches(r, f)) ?? null),
    insertMany: async (added: Row[]) => {
      for (const row of added) {
        rows.push({ _id: new Types.ObjectId(), reference: null, paidAt: null, ...row });
      }
    },
    findOneAndUpdate: (f: Row, u: Row, o: Row = {}) =>
      query(() => {
        let row = rows.find((r) => matches(r, f));
        if (!row && o.upsert) {
          row = { _id: new Types.ObjectId(), ...f };
          rows.push(row);
        }
        if (row) Object.assign(row, u.$set);
        return row ?? null;
      }),
    updateMany: (f: Row, u: Row) =>
      query(() => rows.filter((r) => matches(r, f)).forEach((r) => Object.assign(r, u.$set))),
    deleteMany: (f: Row) =>
      query(() => {
        for (const r of rows.filter((x) => matches(x, f))) rows.splice(rows.indexOf(r), 1);
      }),
  };
}

const unitA = new Types.ObjectId();
const unitB = new Types.ObjectId();
const admin = {
  id: new Types.ObjectId().toHexString(),
  name: 'Fin',
  roles: ['finance'],
  permissions: [],
};

function setup(role: 'owner' | 'staff' = 'owner') {
  const lab = (unitId: Types.ObjectId, name: string, city: string, pin: string) => ({
    _id: new Types.ObjectId(),
    unitId,
    name,
    city: city.toLowerCase(),
    cityLabel: city,
    address: `1 Road ${pin}`,
  });
  const labs = table([
    lab(unitA, 'Alpha Lab', 'Lucknow', '226001'),
    lab(unitB, 'Beta Lab', 'Kanpur', '208001'),
  ]);
  const audit = { record: jest.fn(async (_entry: { action: string }) => undefined) };
  const workspaces = { open: jest.fn(async () => ({ kind: 'lab', role, status: 'suspended' })) };
  const service = new LabFeesService(
    table() as never,
    table() as never,
    labs as never,
    workspaces as never,
    audit as never,
  );
  return { service, audit };
}

const fee = { amountPaise: 500_000, startMonth: '2026-10' };
const a = unitA.toHexString();

describe('lab partner fee (LB-33)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-10T06:00:00Z')));
  afterEach(() => jest.useRealTimers());

  it('makes one due row for each month from the start month, overdue once the month ended', async () => {
    const { service, audit } = setup();
    const out = await service.set(admin, a, fee);
    expect(out.months.map((m) => [m.month, m.status, m.overdue])).toEqual([
      ['2026-12', 'due', false],
      ['2026-11', 'due', true],
      ['2026-10', 'due', true],
    ]);
    expect(out).toMatchObject({ overdueMonths: 2, overduePaise: 1_000_000, fee });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'lab.fee.set', actorUserId: admin.id }),
    );
  });

  it('turns the month over at midnight IST', async () => {
    const { service } = setup();
    jest.setSystemTime(new Date('2026-12-31T18:29:00Z'));
    expect((await service.set(admin, a, fee)).currentMonth).toBe('2026-12');
    jest.setSystemTime(new Date('2026-12-31T18:30:00Z'));
    const next = await service.adminOne(admin, a);
    expect(next.currentMonth).toBe('2027-01');
    expect(next.months).toHaveLength(4);
    expect(next.overdueMonths).toBe(3);
  });

  it('has no rows before a future start month', async () => {
    const { service } = setup();
    expect((await service.set(admin, a, { ...fee, startMonth: '2027-02' })).months).toEqual([]);
  });

  it('marks a month paid once; the same reference repeats, another conflicts', async () => {
    const { service, audit } = setup();
    await service.set(admin, a, fee);
    const paid = await service.markPaid(admin, a, '2026-10', { reference: 'UTR 1234' });
    expect(paid.months[2]).toMatchObject({ status: 'paid', reference: 'UTR 1234', overdue: false });
    expect(paid.overdueMonths).toBe(1);
    await service.markPaid(admin, a, '2026-10', { reference: 'UTR 1234' });
    await expect(
      service.markPaid(admin, a, '2026-10', { reference: 'UTR 9999' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.markPaid(admin, a, '2026-09', { reference: 'UTR 5555' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(audit.record.mock.calls.filter((c) => c[0].action === 'lab.fee.paid')).toHaveLength(1);
  });

  it('a new amount applies from this month; paid and past months keep theirs', async () => {
    const { service } = setup();
    await service.set(admin, a, fee);
    const out = await service.set(admin, a, { ...fee, amountPaise: 800_000 });
    expect(out.months.map((m) => m.amountPaise)).toEqual([800_000, 500_000, 500_000]);
  });

  it('a later start month removes unpaid months before it, never paid ones', async () => {
    const { service } = setup();
    await service.set(admin, a, fee);
    await service.markPaid(admin, a, '2026-10', { reference: 'UTR 1234' });
    const out = await service.set(admin, a, { ...fee, startMonth: '2026-12' });
    expect(out.months.map((m) => m.month)).toEqual(['2026-12', '2026-10']);
  });

  it('refuses a bad amount, a start month far ahead and an unknown lab', async () => {
    const { service } = setup();
    await expect(service.set(admin, a, { ...fee, amountPaise: 0 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.set(admin, a, { ...fee, startMonth: '2028-01' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.set(admin, new Types.ObjectId().toHexString(), fee)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('lists every lab with overdue ones first, within the person scope', async () => {
    const { service } = setup();
    await service.set(admin, unitB.toHexString(), fee);
    const list = AdminLabFeeListSchema.parse(await service.adminList(admin));
    expect(list.items.map((i) => [i.name, i.overdueMonths])).toEqual([
      ['Beta Lab', 2],
      ['Alpha Lab', 0],
    ]);
    const scoped = {
      ...admin,
      scope: { mode: 'scoped' as const, zoneIds: [], shopUnitIds: [a] },
    };
    expect((await service.adminList(scoped)).items.map((i) => i.name)).toEqual(['Alpha Lab']);
    await expect(service.adminOne(scoped, unitB.toHexString())).rejects.toMatchObject({
      status: 404,
    });
  });

  it('shows the owner their own fee, even while suspended, and refuses staff', async () => {
    const owner = setup();
    await owner.service.set(admin, a, fee);
    const own = LabFeeStatementSchema.parse(await owner.service.forLab('x', a));
    expect(own.overdueMonths).toBe(2);
    await expect(setup('staff').service.forLab('x', a)).rejects.toMatchObject({ status: 403 });
  });
});
