import { PHARMACY_STOCK_MAX, type Workspace } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import type { PharmacyProductsService } from './pharmacy-products.service';
import { PharmacyStockService } from './pharmacy-stock.service';

const unitId = new Types.ObjectId().toHexString();
const accountId = new Types.ObjectId().toHexString();

interface Product {
  _id: Types.ObjectId;
  unitId: Types.ObjectId;
  stock: number;
  lowStockAt: number;
}
interface Movement {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  unitId: Types.ObjectId;
  delta: number;
  stockAfter: number;
  reason: string;
  note?: string;
  actorName?: string;
  at: Date;
}

type Guard = { $gte?: number; $lte?: number };

function setup(
  opts: { stock?: number; ws?: Partial<Workspace>; member?: boolean; movementFails?: boolean } = {},
) {
  const product: Product = {
    _id: new Types.ObjectId(),
    unitId: new Types.ObjectId(unitId),
    stock: opts.stock ?? 5,
    lowStockAt: 5,
  };
  const movements: Movement[] = [];
  let tick = 0;
  const q = <T>(v: T) => ({
    exec: () => Promise.resolve(v),
    select: () => ({ exec: () => Promise.resolve(v) }),
  });
  const productModel = {
    // One synchronous check-and-update, like a single MongoDB conditional update.
    findOneAndUpdate: (
      f: { _id: Types.ObjectId; unitId: Types.ObjectId; stock: Guard },
      u: { $inc: { stock: number } },
    ) => {
      const ok =
        product._id.equals(f._id) &&
        product.unitId.equals(f.unitId) &&
        (f.stock.$gte === undefined || product.stock >= f.stock.$gte) &&
        (f.stock.$lte === undefined || product.stock <= f.stock.$lte);
      if (!ok) return q(null);
      product.stock += u.$inc.stock;
      return q({ ...product });
    },
    findOne: (f: { _id: Types.ObjectId; unitId: Types.ObjectId }) =>
      q(product._id.equals(f._id) && product.unitId.equals(f.unitId) ? { ...product } : null),
    updateOne: (_f: unknown, u: { $inc: { stock: number } }) => {
      product.stock += u.$inc.stock;
      return q({});
    },
  };
  const movementModel = {
    create: (d: Omit<Movement, '_id'>) => {
      if (opts.movementFails) return Promise.reject(new Error('db down'));
      const row = { ...d, _id: new Types.ObjectId(), at: new Date(1_800_000_000_000 + tick++) };
      movements.push(row);
      return Promise.resolve(row);
    },
    find: () => {
      let list = [...movements].sort((a, b) => b.at.getTime() - a.at.getTime());
      const chain = {
        sort: () => chain,
        skip: (n: number) => {
          list = list.slice(n);
          return chain;
        },
        limit: (n: number) => {
          list = list.slice(0, n);
          return chain;
        },
        exec: () => Promise.resolve(list),
      };
      return chain;
    },
  };
  const accounts = { findById: () => q({ name: 'Asha Owner' }) };
  const productsService = {
    present: (_unit: string, p: Product) =>
      Promise.resolve({ id: p._id.toHexString(), stock: p.stock }),
  } as unknown as PharmacyProductsService;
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
  const service = new PharmacyStockService(
    productModel as never,
    movementModel as never,
    accounts as never,
    productsService,
    workspaces,
  );
  return { service, product, movements, pid: product._id.toHexString() };
}

describe('PharmacyStockService', () => {
  it('adds stock and writes a movement with the actor and the resulting count', async () => {
    const { service, product, movements, pid } = setup({ stock: 5 });
    const r = await service.adjust(accountId, unitId, pid, { delta: 10, reason: 'received' });
    expect(product.stock).toBe(15);
    expect(r.movement).toMatchObject({
      delta: 10,
      stockAfter: 15,
      reason: 'received',
      actorName: 'Asha Owner',
      orderId: null,
    });
    expect(r.product).toMatchObject({ stock: 15 });
    expect(movements).toHaveLength(1);
  });

  it('removes stock, down to exactly zero', async () => {
    const { service, product, pid } = setup({ stock: 5 });
    await service.adjust(accountId, unitId, pid, { delta: -2, reason: 'damaged', note: 'wet' });
    const last = await service.adjust(accountId, unitId, pid, { delta: -3, reason: 'expired' });
    expect(product.stock).toBe(0);
    expect(last.movement.stockAfter).toBe(0);
  });

  it('refuses to go below zero with the current stock in the details, and writes nothing', async () => {
    const { service, product, movements, pid } = setup({ stock: 2 });
    await expect(
      service.adjust(accountId, unitId, pid, { delta: -3, reason: 'correction' }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT', details: { stock: 2 } });
    expect(product.stock).toBe(2);
    expect(movements).toHaveLength(0);
  });

  it('lets exactly one of two parallel removes of the last unit succeed', async () => {
    const { service, product, movements, pid } = setup({ stock: 1 });
    const results = await Promise.allSettled([
      service.adjustStock({ unitId, productId: pid, delta: -1, reason: 'order_placed' }),
      service.adjustStock({ unitId, productId: pid, delta: -1, reason: 'order_placed' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected');
    expect(failed).toMatchObject({ reason: { status: 409, details: { stock: 0 } } });
    expect(product.stock).toBe(0);
    expect(movements).toHaveLength(1);
  });

  it('refuses a count above the shelf limit', async () => {
    const { service, pid } = setup({ stock: PHARMACY_STOCK_MAX - 1 });
    await expect(
      service.adjust(accountId, unitId, pid, { delta: 5, reason: 'received' }),
    ).rejects.toMatchObject({ status: 409, details: { stock: PHARMACY_STOCK_MAX - 1 } });
  });

  it('puts the count back when the movement cannot be written', async () => {
    const { service, product, pid } = setup({ stock: 5, movementFails: true });
    await expect(
      service.adjust(accountId, unitId, pid, { delta: -2, reason: 'damaged' }),
    ).rejects.toThrow('db down');
    expect(product.stock).toBe(5);
  });

  it('rejects server-only reasons, a zero change and wrong signs on the route', async () => {
    const { service, product, pid } = setup();
    for (const body of [
      { delta: -1, reason: 'order_placed' },
      { delta: 1, reason: 'import' },
      { delta: 1, reason: 'order_cancelled' },
      { delta: 0, reason: 'correction' },
      { delta: -1, reason: 'received' },
      { delta: 1, reason: 'damaged' },
      { delta: 1.5, reason: 'correction' },
      { delta: 1, reason: 'correction', orderId: 'x' },
    ]) {
      await expect(service.adjust(accountId, unitId, pid, body)).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(product.stock).toBe(5);
  });

  it('lets the server record its own reasons through adjustStock', async () => {
    const { service, movements, pid } = setup({ stock: 5 });
    const orderId = new Types.ObjectId().toHexString();
    const { movement } = await service.adjustStock({
      unitId,
      productId: pid,
      delta: -2,
      reason: 'order_placed',
      orderId,
    });
    expect(movement.reason).toBe('order_placed');
    expect(movements[0]?.stockAfter).toBe(3);
  });

  it('is 404 for a product of another shop or a bad id', async () => {
    const { service } = setup();
    const other = new Types.ObjectId().toHexString();
    await expect(
      service.adjust(accountId, unitId, other, { delta: 1, reason: 'received' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.adjust(accountId, unitId, 'nope', { delta: 1, reason: 'received' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.history(accountId, unitId, other, {})).rejects.toMatchObject({
      status: 404,
    });
  });

  it('refuses a non-member with 403, and staff cannot adjust', async () => {
    const outsider = setup({ member: false });
    await expect(
      outsider.service.adjust(accountId, unitId, outsider.pid, { delta: 1, reason: 'received' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      outsider.service.history(accountId, unitId, outsider.pid, {}),
    ).rejects.toMatchObject({ status: 403 });
    const staff = setup({ ws: { role: 'staff', permissions: ['orders'] } });
    await expect(
      staff.service.adjust(accountId, unitId, staff.pid, { delta: 1, reason: 'received' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(staff.service.history(accountId, unitId, staff.pid, {})).resolves.toBeDefined();
  });

  it('pages the history, newest first', async () => {
    const { service, pid } = setup({ stock: 0 });
    for (let i = 1; i <= 5; i += 1) {
      await service.adjust(accountId, unitId, pid, { delta: i, reason: 'received' });
    }
    const first = await service.history(accountId, unitId, pid, { limit: 2 });
    expect(first.items.map((m) => m.delta)).toEqual([5, 4]);
    expect(first.nextCursor).not.toBeNull();
    const second = await service.history(accountId, unitId, pid, {
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.items.map((m) => m.delta)).toEqual([3, 2]);
    const last = await service.history(accountId, unitId, pid, {
      limit: 2,
      cursor: second.nextCursor ?? undefined,
    });
    expect(last.items.map((m) => m.delta)).toEqual([1]);
    expect(last.nextCursor).toBeNull();
    await expect(service.history(accountId, unitId, pid, { cursor: '!!' })).rejects.toMatchObject({
      status: 400,
    });
  });
});
