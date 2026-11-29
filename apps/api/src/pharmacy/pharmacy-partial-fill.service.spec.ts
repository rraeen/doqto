import {
  PHARMACY_ROLE_PERMISSIONS,
  computePharmacyBill,
  type PharmacyBill,
  type Workspace,
} from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { shopActions } from './pharmacy-order-presenters';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyPartialFillService, recalculateBill } from './pharmacy-partial-fill.service';

const line = (pricePaise: number, qty: number, gstPercent = 12) => ({
  mrpPaise: pricePaise + 1000,
  pricePaise,
  gstPercent,
  qty,
});
const billOf = (
  lines: ReturnType<typeof line>[],
  fee: number,
  freeAbove: number | null = null,
  fulfilment: 'delivery' | 'pickup' = 'delivery',
) =>
  computePharmacyBill(
    lines.map((l) => ({ ...l, issue: null })),
    { deliveryFeePaise: fee, freeDeliveryAbovePaise: freeAbove, minOrderPaise: 0 },
    fulfilment,
  );

describe('recalculateBill (PH-51)', () => {
  it('takes the removed lines off, keeps GST inside the price, and keeps the fee', () => {
    const old = billOf([line(4000, 1), line(2000, 2)], 3000);
    const next = recalculateBill(
      old,
      [line(4000, 1)],
      { feePaise: 3000, freeAbovePaise: null },
      'delivery',
    );
    expect(next).toMatchObject({
      itemsPaise: 4000,
      deliveryFeePaise: 3000,
      totalPaise: 7000,
      gstIncludedPaise: 429,
    });
    expect(old.totalPaise - next.totalPaise).toBe(4000);
    // GST is shown, never added: 4000 at 12% includes 4000 * 12 / 112 = 428.57, rounded.
    expect(next.totalPaise).toBe(next.itemsPaise + next.deliveryFeePaise);
  });

  it('never raises the delivery fee, even if free delivery was lost', () => {
    // Free above 8000: the old order (8000) was free; the remainder (4000) would pay 3000 now.
    const old = billOf([line(4000, 1), line(2000, 2)], 3000, 8000);
    expect(old.deliveryFeePaise).toBe(0);
    const next = recalculateBill(
      old,
      [line(4000, 1)],
      { feePaise: 3000, freeAbovePaise: 8000 },
      'delivery',
    );
    expect(next).toMatchObject({
      deliveryFeePaise: 0,
      totalPaise: 4000,
      freeDeliveryApplied: true,
      amountToFreeDeliveryPaise: null,
    });
  });

  it('lets the fee drop when free delivery now applies', () => {
    const old: PharmacyBill = billOf([line(1000, 1), line(9000, 1)], 3000, null);
    const next = recalculateBill(
      old,
      [line(9000, 1)],
      { feePaise: 3000, freeAbovePaise: 5000 },
      'delivery',
    );
    expect(next).toMatchObject({
      deliveryFeePaise: 0,
      totalPaise: 9000,
      freeDeliveryApplied: true,
    });
  });

  it('does not check the shop minimum again, and has no fee for pickup', () => {
    const old = billOf([line(4000, 1), line(2000, 2)], 3000);
    const below = recalculateBill(
      old,
      [line(1000, 1)],
      { feePaise: 3000, freeAbovePaise: null },
      'delivery',
    );
    expect(below).toMatchObject({ amountToMinimumPaise: 0, minOrderPaise: 0 });
    const pickupOld = billOf([line(4000, 1), line(2000, 2)], 3000, null, 'pickup');
    const pickup = recalculateBill(
      pickupOld,
      [line(4000, 1)],
      { feePaise: 3000, freeAbovePaise: null },
      'pickup',
    );
    expect(pickup).toMatchObject({ deliveryFeePaise: 0, totalPaise: 4000 });
  });
});

describe('who may mark items unavailable (PH-51)', () => {
  const unitId = new Types.ObjectId().toHexString();
  function service(role: 'owner' | 'pharmacist' | 'none' | 'outsider') {
    const member: Pick<Workspace, 'role' | 'permissions'> =
      role === 'owner'
        ? { role: 'owner', permissions: [] }
        : {
            role: 'staff',
            permissions: role === 'pharmacist' ? [...PHARMACY_ROLE_PERMISSIONS.pharmacist] : [],
          };
    const workspaces = {
      open: () =>
        role === 'outsider'
          ? Promise.reject(AppException.notFound('Service not found'))
          : Promise.resolve({ id: unitId, kind: 'pharmacy', status: 'verified', ...member }),
    } as unknown as WorkspacesService;
    return new PharmacyPartialFillService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      workspaces,
    );
  }
  const status = async (p: Promise<unknown>) => {
    try {
      await p;
      return 0;
    } catch (e) {
      return e instanceof AppException ? e.getStatus() : -1;
    }
  };
  const id = new Types.ObjectId().toHexString();
  const body = { productId: new Types.ObjectId().toHexString() };

  it('needs the orders permission: pharmacist yes, no-permission staff and non-members 403', async () => {
    expect(await status(service('none').markUnavailable('a', unitId, id, body))).toBe(403);
    expect(await status(service('outsider').markUnavailable('a', unitId, id, body))).toBe(403);
    expect(await status(service('pharmacist').markUnavailable('a', unitId, id, body))).not.toBe(
      403,
    );
    expect(await status(service('owner').markUnavailable('a', unitId, id, body))).not.toBe(403);
  });

  it('refuses a bad body before touching anything', async () => {
    expect(
      await status(service('owner').markUnavailable('a', unitId, id, { productId: 'x' })),
    ).toBe(400);
    expect(
      await status(service('owner').markUnavailable('a', unitId, id, { ...body, extra: 1 })),
    ).toBe(400);
  });

  it('offers no packing while the patient is deciding', () => {
    const order = (partialFill: unknown) =>
      ({
        status: 'accepted',
        fulfilment: 'delivery',
        partialFill,
      }) as unknown as PharmacyOrderDocument;
    const owner = { role: 'owner' as const, permissions: [] };
    expect(shopActions(order({ status: 'awaiting_patient' }), owner)).toEqual(['cancelled']);
    expect(shopActions(order({ status: 'accepted' }), owner)).toEqual(['packed', 'cancelled']);
    expect(shopActions(order(null), owner)).toEqual(['packed', 'cancelled']);
  });
});
