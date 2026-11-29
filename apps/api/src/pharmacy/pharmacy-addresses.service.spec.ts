import { MY_ADDRESSES_MAX } from '@doqto/shared';
import { Types } from 'mongoose';
import { PharmacyAddressesService } from './pharmacy-addresses.service';

interface Row {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  location?: unknown;
  [k: string]: unknown;
}

/** An in-memory model with the few queries the service uses, and the one-default-per-user index. */
function fakeModel() {
  const rows: Row[] = [];
  let tick = 0;
  const q = <T>(v: T) => ({
    exec: () => Promise.resolve(v),
    sort: () => ({ exec: () => Promise.resolve(v) }),
  });
  const sameUser = (r: Row, f: { userId?: Types.ObjectId }) =>
    !f.userId || r.userId.equals(f.userId);
  const model = {
    rows,
    countDocuments: (f: { userId: Types.ObjectId }) => q(rows.filter((r) => sameUser(r, f)).length),
    find: (f: { userId: Types.ObjectId }) => {
      const list = rows
        .filter((r) => sameUser(r, f))
        .sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            b.createdAt.getTime() - a.createdAt.getTime(),
        );
      return q(list);
    },
    findOne: (f: { _id?: Types.ObjectId; userId: Types.ObjectId }) => {
      const list = rows
        .filter((r) => sameUser(r, f) && (!f._id || r._id.equals(f._id)))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return q(list[0] ?? null);
    },
    create: (d: Partial<Row>) => {
      if (d.isDefault && rows.some((r) => r.isDefault && d.userId && r.userId.equals(d.userId))) {
        return Promise.reject(Object.assign(new Error('dup'), { code: 11000 }));
      }
      tick += 1;
      const row = {
        ...d,
        _id: new Types.ObjectId(),
        createdAt: new Date(1_800_000_000_000 + tick * 1000),
        updatedAt: new Date(1_800_000_000_000 + tick * 1000),
      } as Row;
      rows.push(row);
      return Promise.resolve(row);
    },
    updateMany: (
      f: { userId: Types.ObjectId; isDefault: boolean; _id?: { $ne: Types.ObjectId } },
      u: { $set: { isDefault: boolean } },
    ) => {
      for (const r of rows) {
        if (sameUser(r, f) && r.isDefault === f.isDefault && !(f._id && r._id.equals(f._id.$ne))) {
          r.isDefault = u.$set.isDefault;
        }
      }
      return q({});
    },
    updateOne: (f: { _id: Types.ObjectId }, u: { $set: Partial<Row> }) => {
      Object.assign(rows.find((r) => r._id.equals(f._id)) ?? {}, u.$set);
      return q({});
    },
    findOneAndUpdate: (
      f: { _id: Types.ObjectId },
      u: { $set?: Record<string, unknown>; $unset?: Record<string, ''> },
    ) => {
      const row = rows.find((r) => r._id.equals(f._id));
      if (!row) return q(null);
      Object.assign(row, u.$set);
      for (const k of Object.keys(u.$unset ?? {})) delete row[k];
      return q(row);
    },
    deleteOne: (f: { _id: Types.ObjectId }) => {
      const i = rows.findIndex((r) => r._id.equals(f._id));
      if (i >= 0) rows.splice(i, 1);
      return q({});
    },
  };
  return model;
}

const anna = new Types.ObjectId().toHexString();
const ben = new Types.ObjectId().toHexString();

const body = (extra: Record<string, unknown> = {}) => ({
  label: 'Home',
  name: 'Asha Rao',
  phone: '+919876543210',
  line1: '12 Market Road',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  ...extra,
});

function setup() {
  const model = fakeModel();
  return { model, service: new PharmacyAddressesService(model as never) };
}

describe('PharmacyAddressesService', () => {
  it('makes the first address the default and keeps the others as they are', async () => {
    const { service } = setup();
    const first = await service.create(anna, body());
    const second = await service.create(anna, body({ label: 'Work' }));
    expect(first.isDefault).toBe(true);
    expect(second.isDefault).toBe(false);
    expect(first).toMatchObject({
      line2: null,
      location: null,
      name: 'Asha Rao',
      state: 'Uttar Pradesh',
    });
  });

  it('moves the default when a new default is created or an address is set as default', async () => {
    const { service } = setup();
    const a = await service.create(anna, body());
    const b = await service.create(anna, body({ label: 'Work', isDefault: true }));
    let list = (await service.list(anna)).items;
    expect(list.filter((x) => x.isDefault).map((x) => x.id)).toEqual([b.id]);
    expect(list[0]?.id).toBe(b.id);
    await service.update(anna, a.id, { isDefault: true });
    list = (await service.list(anna)).items;
    expect(list.filter((x) => x.isDefault).map((x) => x.id)).toEqual([a.id]);
  });

  it('lists the default first, then newest first', async () => {
    const { service } = setup();
    const a = await service.create(anna, body({ label: 'A' }));
    const b = await service.create(anna, body({ label: 'B' }));
    const c = await service.create(anna, body({ label: 'C' }));
    expect((await service.list(anna)).items.map((x) => x.id)).toEqual([a.id, c.id, b.id]);
  });

  it('refuses to turn the default off, and edits other fields', async () => {
    const { service } = setup();
    const a = await service.create(anna, body());
    await expect(service.update(anna, a.id, { isDefault: false })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    const edited = await service.update(anna, a.id, {
      label: 'Flat',
      line2: 'Gate 2',
      location: { type: 'Point', coordinates: [80.9, 26.8] },
    });
    expect(edited).toMatchObject({ label: 'Flat', line2: 'Gate 2', isDefault: true });
    expect(edited.location?.coordinates).toEqual([80.9, 26.8]);
    const cleared = await service.update(anna, a.id, { line2: null, location: null });
    expect(cleared).toMatchObject({ line2: null, location: null });
  });

  it('promotes the newest other address when the default is deleted, and leaves it alone otherwise', async () => {
    const { service } = setup();
    const a = await service.create(anna, body({ label: 'A' }));
    const b = await service.create(anna, body({ label: 'B' }));
    const c = await service.create(anna, body({ label: 'C' }));
    await service.remove(anna, b.id);
    expect((await service.list(anna)).items.map((x) => [x.id, x.isDefault])).toEqual([
      [a.id, true],
      [c.id, false],
    ]);
    await service.remove(anna, a.id);
    expect((await service.list(anna)).items.map((x) => [x.id, x.isDefault])).toEqual([
      [c.id, true],
    ]);
    await service.remove(anna, c.id);
    expect((await service.list(anna)).items).toEqual([]);
  });

  it('stops at the limit with CONFLICT and takes new ones after a delete', async () => {
    const { service } = setup();
    const made = [];
    for (let i = 0; i < MY_ADDRESSES_MAX; i += 1)
      made.push(await service.create(anna, body({ label: 'L' + i })));
    await expect(service.create(anna, body())).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    await service.remove(anna, made[3]!.id);
    await expect(service.create(anna, body())).resolves.toBeDefined();
  });

  it('keeps two patients apart: lists, reads, edits and deletes of the other one are 404', async () => {
    const { service } = setup();
    const mine = await service.create(anna, body());
    await service.create(ben, body({ label: 'Ben home' }));
    expect((await service.list(ben)).items).toHaveLength(1);
    expect((await service.list(ben)).items[0]?.label).toBe('Ben home');
    await expect(service.update(ben, mine.id, { label: 'Mine now' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.remove(ben, mine.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.ownedForOrder(ben, mine.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.ownedForOrder(anna, mine.id)).resolves.toMatchObject({ id: mine.id });
    expect((await service.list(anna)).items[0]?.label).toBe('Home');
    await expect(service.remove(anna, 'not-an-id')).rejects.toMatchObject({ status: 404 });
  });

  it('keeps each patient with exactly one default', async () => {
    const { service } = setup();
    await service.create(anna, body());
    await service.create(ben, body());
    await service.create(anna, body({ isDefault: true }));
    for (const user of [anna, ben]) {
      expect((await service.list(user)).items.filter((x) => x.isDefault)).toHaveLength(1);
    }
  });

  it('validates: 6-digit PIN code, phone, name, state, unknown keys and an empty update', async () => {
    const { service } = setup();
    for (const bad of [
      body({ pincode: '12345' }),
      body({ pincode: '026001' }),
      body({ phone: '98765' }),
      body({ name: '' }),
      body({ state: '' }),
      body({ userId: anna }),
      body({ isDefault: 'yes' }),
    ]) {
      await expect(service.create(anna, bad)).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
    const a = await service.create(anna, body());
    await expect(service.update(anna, a.id, {})).rejects.toMatchObject({ status: 400 });
    await expect(service.update(anna, a.id, { pincode: 'abc123' })).rejects.toMatchObject({
      status: 400,
    });
  });
});
