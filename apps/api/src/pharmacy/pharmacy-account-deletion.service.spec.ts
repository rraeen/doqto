import { Types } from 'mongoose';
import { PharmacyAccountDeletionService } from './pharmacy-account-deletion.service';

type Row = Record<string, unknown> & { _id: Types.ObjectId; userId: Types.ObjectId };

/** A tiny in-memory model: only the filters this service uses. */
function fakeModel(rows: Row[]) {
  const same = (r: Row, f: Record<string, unknown>) => {
    if (f.userId && !r.userId.equals(f.userId as Types.ObjectId)) return false;
    if ('address' in f && r.address === null) return false;
    if ('note' in f && r.note === null) return false;
    if (typeof f.status === 'string' && r.status !== f.status) return false;
    return true;
  };
  const openStatuses = (r: Row, f: Record<string, unknown>) => {
    const or = f.$or as Array<Record<string, unknown>> | undefined;
    if (!or) return true;
    return or.some((c) => {
      const st = c.status as { $in: string[] } | undefined;
      if (st) return st.$in.includes(r.status as string);
      if (c['partialFill.status']) {
        return (r.partialFill as { status?: string } | null)?.status === c['partialFill.status'];
      }
      return (r.dispute as { status?: string } | null)?.status === c['dispute.status'];
    });
  };
  return {
    find: (f: Record<string, unknown>) => ({
      lean: () => ({
        exec: () => Promise.resolve(rows.filter((r) => same(r, f) && openStatuses(r, f))),
      }),
    }),
    updateMany: (f: Record<string, unknown>, u: { $set: Record<string, unknown> }) => ({
      exec: () => {
        for (const r of rows) if (same(r, f)) Object.assign(r, u.$set);
        return Promise.resolve();
      },
    }),
    deleteMany: (f: { userId: Types.ObjectId }) => ({
      exec: () => {
        for (let i = rows.length - 1; i >= 0; i--)
          if (rows[i]!.userId.equals(f.userId)) rows.splice(i, 1);
        return Promise.resolve();
      },
    }),
  };
}

const order = (userId: Types.ObjectId, status: string, extra: Partial<Row> = {}): Row => ({
  _id: new Types.ObjectId(),
  userId,
  status,
  phone: '+919800000001',
  note: 'ring the bell',
  address: { name: 'Asha Rao', line1: '12 MG Road' },
  bill: { totalPaise: 12345 },
  items: [{ name: 'Paracetamol', qty: 2 }],
  partialFill: null,
  dispute: null,
  ...extra,
});

function setup(orders: Row[], addresses: Row[] = [], carts: Row[] = [], disputes: Row[] = []) {
  const svc = new PharmacyAccountDeletionService(
    fakeModel(orders) as never,
    fakeModel(disputes) as never,
    fakeModel(addresses) as never,
    fakeModel(carts) as never,
  );
  return svc;
}

describe('PharmacyAccountDeletionService (PH-94)', () => {
  const me = new Types.ObjectId();
  const other = new Types.ObjectId();

  it.each(['payment_pending', 'placed', 'accepted', 'packed', 'dispatched', 'out_for_delivery'])(
    'blocks deletion while an order is %s, naming only the count',
    async (status) => {
      const svc = setup([order(me, status), order(me, 'delivered'), order(other, 'placed')]);
      const err = await svc.assertNoOpenOrders(me).catch((e: unknown) => e as Error);
      expect(err).toBeInstanceOf(Error);
      const msg = JSON.stringify((err as Error).message ?? err);
      expect(msg).toMatch(/1 open pharmacy order/);
      expect(msg).not.toMatch(/Paracetamol|Asha|MG Road/);
    },
  );

  it('blocks on an open partial fill, an open dispute and an open dispute record', async () => {
    const a = order(me, 'delivered', { partialFill: { status: 'awaiting_patient' } });
    const b = order(me, 'delivered', { dispute: { status: 'open' } });
    const c = order(me, 'delivered');
    const disputes = [
      { _id: new Types.ObjectId(), userId: me, status: 'open', orderId: c._id },
    ] as Row[];
    await expect(setup([a], [], [], []).assertNoOpenOrders(me)).rejects.toBeDefined();
    await expect(setup([b]).assertNoOpenOrders(me)).rejects.toBeDefined();
    const err = await setup([a, b, c], [], [], disputes)
      .assertNoOpenOrders(me)
      .catch((e: unknown) => e as Error);
    expect(JSON.stringify(err)).toMatch(/3 open pharmacy orders/);
  });

  it('allows deletion when every order is closed', async () => {
    const svc = setup([order(me, 'delivered'), order(me, 'rejected'), order(me, 'cancelled')]);
    await expect(svc.assertNoOpenOrders(me)).resolves.toBeUndefined();
  });

  it('anonymises closed orders, keeps totals and items, removes addresses and cart, spares others', async () => {
    const mine = order(me, 'delivered');
    const pickup = order(me, 'picked_up', { address: null, note: null });
    const theirs = order(other, 'delivered');
    const addresses = [
      { _id: new Types.ObjectId(), userId: me },
      { _id: new Types.ObjectId(), userId: other },
    ] as Row[];
    const carts = [
      { _id: new Types.ObjectId(), userId: me },
      { _id: new Types.ObjectId(), userId: other },
    ] as Row[];
    await setup([mine, pickup, theirs], addresses, carts).anonymise(me);

    expect(mine.phone).toBe('deleted');
    expect(mine.note).toBe('deleted');
    expect(mine.address).toEqual({ name: 'Deleted patient', anonymised: true });
    expect(mine.bill).toEqual({ totalPaise: 12345 });
    expect(mine.items).toEqual([{ name: 'Paracetamol', qty: 2 }]);
    expect(pickup.address).toBeNull();
    expect(pickup.note).toBeNull();
    expect(theirs.phone).toBe('+919800000001');
    expect(theirs.address).toEqual({ name: 'Asha Rao', line1: '12 MG Road' });
    expect(addresses.map((r) => r.userId.toHexString())).toEqual([other.toHexString()]);
    expect(carts.map((r) => r.userId.toHexString())).toEqual([other.toHexString()]);
  });

  it('logs nothing', async () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await setup([order(me, 'delivered')]).anonymise(me);
    expect(spy).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    spy.mockRestore();
    warn.mockRestore();
  });
});
