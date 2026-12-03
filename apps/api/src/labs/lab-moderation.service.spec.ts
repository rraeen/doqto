import { AdminLabListingListSchema, AdminLabListingSchema, LabVisibilitySchema } from '@doqto/shared';
import { Types } from 'mongoose';
import { LabModerationService } from './lab-moderation.service';
import { LabsService } from './labs.service';

type Row = Record<string, any>;

const same = (a: unknown, b: unknown) => String(a) === String(b);
function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, want]) => {
    if (key === '$or') return (want as Row[]).some((f) => matches(row, f));
    if (want === null) return row[key] == null;
    if (want instanceof RegExp) return want.test(row[key]);
    if (want && typeof want === 'object' && !(want instanceof Types.ObjectId)) {
      if ('$in' in want) return (want.$in as unknown[]).some((v) => same(v, row[key]));
      if ('$ne' in want) return want.$ne === null ? row[key] != null : !same(row[key], want.$ne);
    }
    return same(row[key], want);
  });
}

/** Just enough of a Mongoose model. */
function table(rows: Row[] = []) {
  const query = <T>(value: () => T) => {
    const q = { sort: () => q, limit: () => q, lean: () => q, exec: async () => value() };
    return q;
  };
  return {
    rows,
    find: (f: Row = {}) => query(() => rows.filter((r) => matches(r, f))),
    findOne: (f: Row) => query(() => rows.find((r) => matches(r, f)) ?? null),
    findOneAndUpdate: (f: Row, u: Row) =>
      query(() => {
        const row = rows.find((r) => matches(r, f));
        if (!row) return null;
        Object.assign(row, u.$set);
        for (const key of Object.keys(u.$unset ?? {})) delete row[key];
        return row;
      }),
    aggregate: async (stages: Row[]) => {
      const counts = new Map<string, { _id: unknown; n: number }>();
      for (const r of rows.filter((x) => matches(x, stages[0]!.$match))) {
        const c = counts.get(String(r.unitId)) ?? { _id: r.unitId, n: 0 };
        c.n += 1;
        counts.set(String(r.unitId), c);
      }
      return [...counts.values()];
    },
  };
}

const lab = (name: string, cityLabel: string, pin: string) => ({
  _id: new Types.ObjectId(),
  unitId: new Types.ObjectId(),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
  city: cityLabel.toLowerCase(),
  cityLabel,
  address: `1 Road ${pin}`,
  isListed: true,
  nablAccredited: false,
  homeCollection: false,
});
const labTest = (unitId: Types.ObjectId, name: string) => ({
  _id: new Types.ObjectId(),
  unitId,
  name,
  pricePaise: 40_000,
  active: true,
  homeCollection: false,
});

const admin = {
  id: new Types.ObjectId().toHexString(),
  name: 'Sam',
  roles: ['support'],
  permissions: [],
};
const zoned = {
  ...admin,
  scope: { mode: 'scoped' as const, zoneIds: ['z1'], shopUnitIds: [] },
};

function setup() {
  const alpha = lab('Alpha Lab', 'Lucknow', '226001');
  const beta = lab('Beta Lab', 'Kanpur', '208001');
  const thyroid = labTest(alpha.unitId, 'Thyroid profile');
  const sugar = labTest(alpha.unitId, 'Sugar fasting');
  const other = labTest(beta.unitId, 'Thyroid total');
  const labs = table([alpha, beta]);
  const tests = table([thyroid, sugar, other]);
  const ownerId = new Types.ObjectId();
  const memberships = table([{ unitId: alpha.unitId, role: 'owner', accountId: ownerId }]);
  const accounts = table([
    { _id: ownerId, email: 'owner@alpha.test', name: 'Owner' },
    { _id: new Types.ObjectId(admin.id), name: 'Sam' },
  ]);
  const audit = { record: jest.fn(async (_e: Row) => undefined) };
  const email = { send: jest.fn(async (_m: Row) => undefined) };
  const scope = {
    areas: jest.fn(async () => [{ id: 'z1', city: 'Lucknow', pincodes: ['226001'] }]),
  };
  const workspaces = {
    open: jest.fn(async () => ({ kind: 'lab', role: 'staff', status: 'verified' })),
  };
  const service = new LabModerationService(
    labs as never,
    tests as never,
    memberships as never,
    accounts as never,
    email as never,
    audit as never,
    scope as never,
    workspaces as never,
  );
  const none = undefined as never;
  const bookings = { create: jest.fn() };
  const patients = new LabsService(
    labs as never,
    table() as never,
    tests as never,
    bookings as never,
    none,
    none,
    none,
    { isDemo: false } as never,
    none,
    none,
    none,
  );
  jest.spyOn(patients, 'expireStale').mockResolvedValue(undefined);
  return { service, patients, alpha, beta, thyroid, sugar, audit, email, bookings };
}

type Setup = ReturnType<typeof setup>;
const A = (s: Setup) => s.alpha.unitId.toHexString();
const why = { reason: 'Wrong price reported' };
const now = new Date('2026-12-02T06:00:00Z');
const order = (testId: Types.ObjectId) => ({
  testIds: [testId.toHexString()],
  patientName: 'Asha',
  mode: 'lab',
  date: '2026-12-04',
  window: 'morning',
  recordsConsent: true,
});
const names = async (s: Setup, q?: string) =>
  (await s.patients.list(undefined, q)).items.map((l) => l.name);
const compared = async (s: Setup) =>
  (await s.patients.compare('thyroid')).items.map((i) => i.labName);

describe('hiding a lab or a test (LB-23)', () => {
  it('takes a lab off the list, search, compare and its page, and refuses bookings', async () => {
    const s = setup();
    const out = await s.service.hideLab(admin, A(s), why);
    AdminLabListingSchema.parse(out);
    expect(out.hidden).toMatchObject({ reason: why.reason, byName: 'Sam' });

    expect(await names(s)).toEqual(['Beta Lab']);
    expect(await names(s, 'thyroid')).toEqual(['Beta Lab']);
    expect(await compared(s)).toEqual(['Beta Lab']);
    await expect(s.patients.profile('alpha-lab')).rejects.toMatchObject({ status: 404 });
    await expect(
      s.patients.create(admin.id, 'alpha-lab', order(s.sugar._id), now),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('takes one test off search, compare, the lab page and booking, and leaves the rest', async () => {
    const s = setup();
    await s.service.hideTest(admin, A(s), s.thyroid._id.toHexString(), why);

    expect(await names(s, 'thyroid')).toEqual(['Beta Lab']);
    expect((await s.patients.list()).items.find((l) => l.name === 'Alpha Lab')?.testCount).toBe(1);
    expect(await compared(s)).toEqual(['Beta Lab']);
    const page = await s.patients.profile('alpha-lab');
    expect(page.catalogue.tests.map((t) => t.name)).toEqual(['Sugar fasting']);
    await expect(
      s.patients.create(admin.id, 'alpha-lab', order(s.thyroid._id), now),
    ).rejects.toMatchObject({ status: 400 });
    expect(s.bookings.create).not.toHaveBeenCalled();
  });

  it('keeps the reason in the audit log and emails the lab owner, both ways', async () => {
    const s = setup();
    const id = s.thyroid._id.toHexString();
    await s.service.hideLab(admin, A(s), why);
    await s.service.unhideLab(admin, A(s), { reason: 'Price fixed' });
    await s.service.hideTest(admin, A(s), id, why);
    const out = await s.service.unhideTest(admin, A(s), id, { reason: 'Checked' });
    expect(out.hidden).toBeNull();
    expect(out.tests.every((t) => t.hidden === null)).toBe(true);
    expect(s.audit.record.mock.calls.map(([e]) => [e.action, e.after.reason])).toEqual([
      ['lab.hide', why.reason],
      ['lab.unhide', 'Price fixed'],
      ['lab.test.hide', why.reason],
      ['lab.test.unhide', 'Checked'],
    ]);
    expect(s.email.send.mock.calls.map(([m]) => [m.to, m.templateKey, m.params])).toEqual([
      ['owner@alpha.test', 'lab_hidden', ['Alpha Lab', why.reason]],
      ['owner@alpha.test', 'lab_unhidden', ['Alpha Lab', 'Price fixed']],
      ['owner@alpha.test', 'lab_test_hidden', ['Thyroid profile', why.reason]],
      ['owner@alpha.test', 'lab_test_unhidden', ['Thyroid profile', 'Checked']],
    ]);
    expect(await compared(s)).toHaveLength(2);
  });

  it('needs a reason, ignores a repeat, and survives a failed email', async () => {
    const s = setup();
    await expect(s.service.hideLab(admin, A(s), { reason: ' ' })).rejects.toMatchObject({
      status: 400,
    });
    s.email.send.mockRejectedValue(new Error('down'));
    await s.service.hideLab(admin, A(s), why);
    await s.service.hideLab(admin, A(s), why);
    expect(s.audit.record).toHaveBeenCalledTimes(1);
    await expect(s.service.unhideLab(admin, A(s), {})).rejects.toMatchObject({ status: 400 });
    await s.service.unhideLab(admin, A(s), why);
    await s.service.unhideLab(admin, A(s), why);
    expect(s.audit.record).toHaveBeenCalledTimes(2);
  });

  it('lets zone-limited staff see and act on their own labs only', async () => {
    const s = setup();
    const beta = s.beta.unitId.toHexString();
    const list = AdminLabListingListSchema.parse(await s.service.list(zoned));
    expect(list.items.map((l) => l.name)).toEqual(['Alpha Lab']);
    await expect(s.service.one(zoned, beta)).rejects.toMatchObject({ status: 404 });
    await expect(s.service.hideLab(zoned, beta, why)).rejects.toMatchObject({ status: 404 });
    await expect(s.service.unhideLab(zoned, beta, why)).rejects.toMatchObject({ status: 404 });
    // A test is only reached through its own lab.
    await expect(
      s.service.hideTest(zoned, A(s), new Types.ObjectId().toHexString(), why),
    ).rejects.toMatchObject({ status: 404 });
    expect(s.audit.record).not.toHaveBeenCalled();
    await s.service.hideLab(zoned, A(s), why);
    expect(s.audit.record).toHaveBeenCalledTimes(1);
  });

  it('tells the lab what is hidden and why', async () => {
    const s = setup();
    await s.service.hideLab(admin, A(s), why);
    await s.service.hideTest(admin, A(s), s.sugar._id.toHexString(), { reason: 'Complaint' });
    const seen = LabVisibilitySchema.parse(await s.service.visibility(admin.id, A(s)));
    expect(seen.hidden?.reason).toBe(why.reason);
    expect(seen.hiddenTests).toMatchObject([{ name: 'Sugar fasting', reason: 'Complaint' }]);
  });
});
