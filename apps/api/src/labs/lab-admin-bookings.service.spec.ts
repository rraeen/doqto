import { platformPermissionsFor } from '@doqto/shared';
import { Types } from 'mongoose';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { LabAdminBookingsService } from './lab-admin-bookings.service';

type Row = Record<string, unknown> & { _id: Types.ObjectId };

function matches(doc: Row, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const value = String(doc[key]);
    const among = (expected as { $in?: unknown[] } | null)?.$in;
    return among ? among.some((v) => String(v) === value) : String(expected) === value;
  });
}

function model(all: Row[]) {
  return {
    find(filter: Record<string, unknown> = {}) {
      let hits = all.filter((r) => matches(r, filter));
      const chain = {
        sort: () => chain,
        skip: (n: number) => ((hits = hits.slice(n)), chain),
        limit: (n: number) => ((hits = hits.slice(0, n)), chain),
        select: () => chain,
        exec: async () => hits,
      };
      return chain;
    },
    countDocuments: (filter: Record<string, unknown>) => ({
      exec: async () => all.filter((r) => matches(r, filter)).length,
    }),
    findById: (id: string) => ({ exec: async () => all.find((r) => String(r._id) === id) ?? null }),
    findOne: (filter: Record<string, unknown>) => ({
      exec: async () => all.find((r) => matches(r, filter)) ?? null,
    }),
  };
}

const lab = (name: string, address: string) => ({
  _id: new Types.ObjectId(),
  unitId: new Types.ObjectId(),
  name,
  address,
  phone: '+912212345678',
});
const north = lab('North Lab', '1 Ring Road, Pune 411001');
const south = lab('South Lab', '9 Lake Road, Pune 411045');
const noPin = lab('Nowhere Lab', 'Behind the temple, Pune');

function booking(at: typeof north, extra: Record<string, unknown> = {}): Row {
  return {
    _id: new Types.ObjectId(),
    unitId: at.unitId,
    code: 'K7Q2MX',
    status: 'requested',
    patientName: 'Asha Rao',
    patientPhone: '+919876543210',
    items: [{ name: 'HIV antibody', pricePaise: 50000 }],
    totalPaise: 50000,
    mode: 'home',
    address: '14 Hill View, Pune 411001',
    note: 'ring twice',
    date: '2026-12-03',
    window: 'morning',
    createdAt: new Date('2026-12-01T05:00:00.000Z'),
    statusHistory: [{ status: 'requested', at: new Date('2026-12-01T05:00:00.000Z') }],
    ...extra,
  };
}

const mine = booking(north);
const other = booking(south, { status: 'accepted', date: '2026-12-04', code: 'B2B2B2' });
const lost = booking(noPin, { code: 'C3C3C3' });

function build() {
  const logs: Record<string, unknown>[] = [];
  const scope = { areas: jest.fn(async () => [{ id: 'z1', city: 'Pune', pincodes: ['411001'] }]) };
  const service = new LabAdminBookingsService(
    model([mine, other, lost]) as never,
    model([north, noPin, south]) as never,
    { create: async (row: Record<string, unknown>) => void logs.push(row) } as never,
    scope as never,
  );
  return { service, logs };
}

const as = (role: string, scoped?: { zoneIds?: string[]; shopUnitIds?: string[] }): PlatformUser =>
  ({
    id: new Types.ObjectId().toHexString(),
    name: 'Ann',
    roles: [role],
    permissions: platformPermissionsFor([role]),
    scope: scoped
      ? { mode: 'scoped', zoneIds: scoped.zoneIds ?? [], shopUnitIds: scoped.shopUnitIds ?? [] }
      : { mode: 'all', zoneIds: [], shopUnitIds: [] },
  }) as never;

const codes = (page: { items: { code: string }[] }) => page.items.map((i) => i.code).sort();

describe('lab bookings oversight (LB-21)', () => {
  it('lists every lab, masked, without test names, address or note', async () => {
    const { service, logs } = build();
    const page = await service.list({}, as('support'));
    expect(codes(page)).toEqual(['B2B2B2', 'C3C3C3', 'K7Q2MX']);
    expect(page.total).toBe(3);
    expect(page.labs.map((l) => l.name)).toEqual(['North Lab', 'Nowhere Lab', 'South Lab']);
    expect(page.items[0]).toMatchObject({ patientName: '**', patientPhone: '+91******3210' });
    expect(JSON.stringify(page)).not.toMatch(/Asha|9876543210|HIV|Hill View|ring twice/);
    expect(logs).toEqual([]);
  });

  it('filters by lab, status and day', async () => {
    const { service } = build();
    const viewer = as('support');
    const unitId = south.unitId.toHexString();
    expect(codes(await service.list({ unitId }, viewer))).toEqual(['B2B2B2']);
    expect(codes(await service.list({ status: 'accepted' }, viewer))).toEqual(['B2B2B2']);
    expect(codes(await service.list({ day: '2026-12-03' }, viewer))).toEqual(['C3C3C3', 'K7Q2MX']);
    await expect(service.list({ day: 'tomorrow' }, viewer)).rejects.toMatchObject({ status: 400 });
  });

  it('pages with a cursor', async () => {
    const { service } = build();
    const first = await service.list({ limit: '2' }, as('support'));
    expect(first.items).toHaveLength(2);
    const second = await service.list({ limit: '2', cursor: first.nextCursor! }, as('support'));
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });

  it('shows a zone-limited person only labs whose PIN code is in their zones', async () => {
    const { service, logs } = build();
    const viewer = as('support', { zoneIds: ['z1'] });
    const page = await service.list({}, viewer);
    expect(codes(page)).toEqual(['K7Q2MX']);
    expect(page.labs.map((l) => l.name)).toEqual(['North Lab']);
    // Asking for a lab outside the zones finds nothing.
    expect((await service.list({ unitId: south.unitId.toHexString() }, viewer)).items).toEqual([]);
    for (const hidden of [other, lost]) {
      await expect(
        service.one(String(hidden._id), viewer, { reveal: 'phone' }),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(logs).toEqual([]);
  });

  it('also shows a lab named on the person, and nothing when nothing is assigned', async () => {
    const { service } = build();
    const named = as('support', { shopUnitIds: [south.unitId.toHexString()] });
    expect(codes(await service.list({}, named))).toEqual(['B2B2B2']);
    const empty = await service.list({}, as('support', {}));
    expect(empty).toEqual({ items: [], nextCursor: null, total: 0, labs: [] });
  });

  it('opens one booking with its timeline, still masked, and logs nothing', async () => {
    const { service, logs } = build();
    const one = await service.one(String(mine._id), as('support'));
    expect(one).toMatchObject({
      labName: 'North Lab',
      labPhone: '+912212345678',
      patientName: '**',
      patientPhone: '+91******3210',
      history: [{ status: 'requested', at: '2026-12-01T05:00:00.000Z' }],
      revealable: ['phone', 'name'],
    });
    expect(JSON.stringify(one)).not.toMatch(/Asha|HIV|Hill View|ring twice/);
    expect(logs).toEqual([]);
  });

  it('reveals what was asked and logs each field', async () => {
    const { service, logs } = build();
    const viewer = as('support');
    const one = await service.one(String(mine._id), viewer, { reveal: ['phone', 'name'] });
    expect(one).toMatchObject({
      patientName: 'Asha Rao',
      patientPhone: '+919876543210',
      revealable: [],
    });
    expect(logs).toEqual(
      ['phone', 'name'].map((field) => ({
        accountId: viewer.id,
        orderId: String(mine._id),
        subject: 'labBooking',
        field,
        at: expect.any(Date),
      })),
    );
  });

  it('keeps the mask and logs nothing for a role without the permission', async () => {
    const { service, logs } = build();
    const one = await service.one(String(mine._id), as('dispatcher'), {
      reveal: ['phone', 'name'],
    });
    expect(one).toMatchObject({ patientName: '**', patientPhone: '+91******3210', revealable: [] });
    expect(logs).toEqual([]);
  });

  it('is a 404 for a booking that does not exist', async () => {
    const { service } = build();
    await expect(service.one('nope', as('support'))).rejects.toMatchObject({ status: 404 });
  });
});
