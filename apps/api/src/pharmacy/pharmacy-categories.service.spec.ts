import { PHARMACY_CATEGORIES_MAX, type Workspace } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyCategoriesService } from './pharmacy-categories.service';

const unitId = new Types.ObjectId().toHexString();

interface Row {
  _id: Types.ObjectId;
  unitId: Types.ObjectId;
  name: string;
  slug: string;
  order: number;
  active: boolean;
}

function setup(opts: { ws?: Partial<Workspace>; member?: boolean; productsIn?: string } = {}) {
  let rows: Row[] = [];
  const add = (name: string, slug: string, order: number): Row => {
    const row = {
      _id: new Types.ObjectId(),
      unitId: new Types.ObjectId(unitId),
      name,
      slug,
      order,
      active: true,
    };
    rows.push(row);
    return row;
  };
  const q = <T>(v: T) => ({ exec: () => Promise.resolve(v) });
  const categories = {
    find: () => q([...rows]),
    findOne: (f: { _id: Types.ObjectId }) => q(rows.find((r) => r._id.equals(f._id)) ?? null),
    create: (d: Omit<Row, '_id'>) => {
      const row = { ...d, _id: new Types.ObjectId() };
      rows.push(row);
      return Promise.resolve(row);
    },
    findOneAndUpdate: (f: { _id: Types.ObjectId }, u: { $set: Partial<Row> }) => {
      const row = rows.find((r) => r._id.equals(f._id));
      if (row) Object.assign(row, u.$set);
      return q(row ?? null);
    },
    deleteOne: (f: { _id: Types.ObjectId }) => {
      rows = rows.filter((r) => !r._id.equals(f._id));
      return q({});
    },
    bulkWrite: (
      ops: {
        updateOne: { filter: { _id: Types.ObjectId }; update: { $set: { order: number } } };
      }[],
    ) => {
      for (const o of ops) {
        const row = rows.find((r) => r._id.equals(o.updateOne.filter._id));
        if (row) row.order = o.updateOne.update.$set.order;
      }
      return Promise.resolve({});
    },
  };
  const products = {
    aggregate: () => q(opts.productsIn ? [{ _id: new Types.ObjectId(opts.productsIn), n: 3 }] : []),
    countDocuments: (f: { categoryId: Types.ObjectId }) =>
      q(opts.productsIn && f.categoryId.toHexString() === opts.productsIn ? 3 : 0),
  };
  const workspaces = {
    open: () =>
      opts.member === false
        ? Promise.reject(AppException.notFound('Service not found'))
        : Promise.resolve({
            id: unitId,
            kind: 'pharmacy',
            status: 'verified',
            role: 'owner',
            permissions: [],
            ...opts.ws,
          }),
  } as unknown as WorkspacesService;
  const service = new PharmacyCategoriesService(categories as never, products as never, workspaces);
  return { service, add, rows: () => rows };
}

describe('PharmacyCategoriesService', () => {
  it('refuses a non-member with 403 on every route', async () => {
    const { service } = setup({ member: false });
    const id = new Types.ObjectId().toHexString();
    const results = [
      service.listFor('a', unitId),
      service.create('a', unitId, { name: 'Vitamins' }),
      service.reorder('a', unitId, { ids: [id] }),
      service.update('a', unitId, id, { active: false }),
      service.remove('a', unitId, id),
    ];
    for (const r of results) await expect(r).rejects.toMatchObject({ status: 403 });
  });

  it('lets a staff member with the categories permission change, and one without cannot even read', async () => {
    const withIt = setup({ ws: { role: 'staff', permissions: ['categories'] } });
    await expect(withIt.service.create('a', unitId, { name: 'Vitamins' })).resolves.toBeDefined();
    const without = setup({ ws: { role: 'staff', permissions: ['orders'] } });
    await expect(without.service.listFor('a', unitId)).rejects.toMatchObject({ status: 403 });
    await expect(without.service.create('a', unitId, { name: 'Vitamins' })).rejects.toMatchObject({
      status: 403,
    });
    const reader = setup({ ws: { role: 'staff', permissions: ['products'] } });
    await expect(reader.service.listFor('a', unitId)).resolves.toBeDefined();
    await expect(reader.service.create('a', unitId, { name: 'Vitamins' })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('adds categories at the end with a slug and rejects a repeated name', async () => {
    const { service } = setup();
    const a = await service.create('a', unitId, { name: 'Pain relief' });
    const b = await service.create('a', unitId, { name: 'Cold and cough' });
    expect(a).toMatchObject({ slug: 'pain-relief', order: 0, active: true, productCount: 0 });
    expect(b.order).toBe(1);
    await expect(service.create('a', unitId, { name: 'pain  RELIEF' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.create('a', unitId, { name: 'PAIN RELIEF' })).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('gives a name without Latin letters its own slug', async () => {
    const { service } = setup();
    const a = await service.create('a', unitId, { name: 'विटामिन' });
    const b = await service.create('a', unitId, { name: 'दर्द की दवा' });
    expect(a.slug).toMatch(/^category-/);
    expect(a.slug).not.toBe(b.slug);
  });

  it('validates the body', async () => {
    const { service } = setup();
    await expect(service.create('a', unitId, { name: 'x' })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    await expect(service.create('a', unitId, { name: 'Vitamins', extra: 1 })).rejects.toMatchObject(
      {
        status: 400,
      },
    );
  });

  it('stops at the limit of categories', async () => {
    const { service, add } = setup();
    for (let i = 0; i < PHARMACY_CATEGORIES_MAX; i += 1) add('Cat ' + i, 'cat-' + i, i);
    await expect(service.create('a', unitId, { name: 'One more' })).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('lists by order with product counts', async () => {
    const { service, add } = setup();
    const second = add('B', 'b', 1);
    add('A', 'a', 0);
    const withProducts = setup({ productsIn: second._id.toHexString() });
    withProducts.rows().push(second, ...setup().rows());
    const plain = await service.listFor('a', unitId);
    expect(plain.items.map((c) => c.name)).toEqual(['A', 'B']);
    const counted = await withProducts.service.listFor('a', unitId);
    expect(counted.items[0]).toMatchObject({ name: 'B', productCount: 3 });
  });

  it('renames, hides, and refuses a name another category has', async () => {
    const { service, add } = setup();
    const a = add('Vitamins', 'vitamins', 0);
    add('Devices', 'devices', 1);
    const renamed = await service.update('a', unitId, a._id.toHexString(), { name: 'Supplements' });
    expect(renamed).toMatchObject({ name: 'Supplements', slug: 'supplements' });
    const hidden = await service.update('a', unitId, a._id.toHexString(), { active: false });
    expect(hidden.active).toBe(false);
    await expect(
      service.update('a', unitId, a._id.toHexString(), { name: 'devices' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(service.update('a', unitId, a._id.toHexString(), {})).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.update('a', unitId, new Types.ObjectId().toHexString(), { active: true }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.update('a', unitId, 'nope', { active: true })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('reorders only with exactly the shop categories', async () => {
    const { service, add } = setup();
    const a = add('A', 'a', 0);
    const b = add('B', 'b', 1);
    const ids = [b, a].map((r) => r._id.toHexString());
    const out = await service.reorder('a', unitId, { ids });
    expect(out.items.map((c) => c.name)).toEqual(['B', 'A']);
    await expect(service.reorder('a', unitId, { ids: [ids[0]!] })).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      service.reorder('a', unitId, { ids: [ids[0]!, new Types.ObjectId().toHexString()] }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(service.reorder('a', unitId, { ids: [ids[0]!, ids[0]!] })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('deletes an empty category and closes the gap in the order', async () => {
    const { service, add, rows } = setup();
    const a = add('A', 'a', 0);
    add('B', 'b', 1);
    add('C', 'c', 2);
    await service.remove('a', unitId, a._id.toHexString());
    expect(rows().map((r) => [r.name, r.order])).toEqual([
      ['B', 0],
      ['C', 1],
    ]);
  });

  it('blocks deleting a category that has products, with the count', async () => {
    const setupFirst = setup();
    const a = setupFirst.add('A', 'a', 0);
    const { service, rows } = setup({ productsIn: a._id.toHexString() });
    rows().push(a);
    await expect(service.remove('a', unitId, a._id.toHexString())).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { productCount: 3 },
    });
    expect(rows()).toHaveLength(1);
  });
});
