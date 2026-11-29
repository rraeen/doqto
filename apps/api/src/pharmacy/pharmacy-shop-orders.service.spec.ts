import { PHARMACY_ROLE_PERMISSIONS, PharmacyShopOrderSchema, type Workspace } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import { respondBy, shopActions, toShopOrder, toShopOrderRow } from './pharmacy-order-presenters';
import { PharmacyShopOrdersService } from './pharmacy-shop-orders.service';

const unitId = new Types.ObjectId().toHexString();
const orderId = new Types.ObjectId().toHexString();

type Role = 'owner' | 'manager' | 'pharmacist' | 'staffNone' | 'outsider';
const member = (role: Role): Pick<Workspace, 'role' | 'permissions'> => {
  if (role === 'owner') return { role: 'owner', permissions: [] };
  if (role === 'manager')
    return { role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.manager] };
  if (role === 'pharmacist')
    return { role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.pharmacist] };
  return { role: 'staff', permissions: [] };
};

function services(role: Role) {
  const workspaces = {
    open: () =>
      role === 'outsider'
        ? Promise.reject(AppException.notFound('Service not found'))
        : Promise.resolve({ id: unitId, kind: 'pharmacy', status: 'verified', ...member(role) }),
  } as unknown as WorkspacesService;
  return new PharmacyShopOrdersService({} as never, {} as never, workspaces, {} as never);
}

/** An order as the database holds it, with every secret field set so a leak would show. */
function storedOrder(over: Partial<Record<string, unknown>> = {}): PharmacyOrderDocument {
  return {
    _id: new Types.ObjectId(orderId),
    number: 'PH-20261127-1234',
    userId: new Types.ObjectId(),
    unitId: new Types.ObjectId(unitId),
    shop: {
      slug: 's',
      name: 'Shop',
      phone: '+919876543210',
      addressLine: '1 Road',
      city: 'Lucknow',
    },
    fulfilment: 'delivery',
    items: [
      {
        productId: new Types.ObjectId(),
        name: 'Vitamin C',
        brand: null,
        strength: '500 mg',
        packSize: null,
        image: null,
        qty: 2,
        mrpPaise: 5000,
        pricePaise: 4000,
        gstPercent: 12,
        linePaise: 8000,
        gstIncludedPaise: 857,
      },
    ],
    bill: {
      itemsPaise: 8000,
      deliveryFeePaise: 3000,
      gstIncludedPaise: 857,
      totalPaise: 11000,
      mrpTotalPaise: 10000,
      freeDeliveryApplied: false,
      amountToFreeDeliveryPaise: null,
      minOrderPaise: 0,
      amountToMinimumPaise: 0,
    },
    address: {
      name: 'Asha Rao',
      phone: '+919876543210',
      line1: '12 Lake Road',
      line2: null,
      city: 'Lucknow',
      state: 'UP',
      pincode: '226001',
      location: null,
    },
    phone: '+919876543210',
    note: 'Ring twice',
    payment: {
      method: 'online',
      status: 'paid',
      gateway: 'demo',
      gatewayOrderId: 'SECRET_GATEWAY_ORDER',
      amountPaise: 11000,
      paymentId: 'SECRET_PAYMENT_ID',
      paidAt: new Date('2026-11-27T10:00:00Z'),
      refundedPaise: 0,
      refundRequestedPaise: 0,
      refunds: [],
      previousGatewayOrderIds: ['SECRET_OLD_ORDER'],
    },
    status: 'placed',
    statusHistory: [
      {
        status: 'payment_pending',
        at: new Date('2026-11-27T09:59:00Z'),
        actor: 'patient',
        note: null,
      },
      { status: 'placed', at: new Date('2026-11-27T10:00:00Z'), actor: 'system', note: null },
    ],
    reason: null,
    deliveryOtpHash: 'SECRET_OTP_HASH',
    deliveryOtpSealed: 'SECRET_OTP_SEALED',
    otpAttempts: 0,
    stockReleased: false,
    idempotencyKey: 'SECRET_IDEMPOTENCY_KEY',
    requestHash: 'SECRET_REQUEST_HASH',
    isDemo: true,
    createdAt: new Date('2026-11-27T09:59:00Z'),
    updatedAt: new Date('2026-11-27T10:00:00Z'),
    ...over,
  } as unknown as PharmacyOrderDocument;
}

const roles: Role[] = ['owner', 'manager', 'pharmacist', 'staffNone', 'outsider'];
const reasonBody = { reason: 'Out of stock today' };
const routes: Record<string, (s: PharmacyShopOrdersService) => Promise<unknown>> = {
  list: (s) => s.list('a', unitId, {}),
  one: (s) => s.one('a', unitId, orderId),
  accept: (s) => s.accept('a', unitId, orderId),
  reject: (s) => s.reject('a', unitId, orderId, reasonBody),
  pack: (s) => s.pack('a', unitId, orderId),
  cancel: (s) => s.cancel('a', unitId, orderId, reasonBody),
  dispatch: (s) => s.dispatch('a', unitId, orderId),
  ready: (s) => s.ready('a', unitId, orderId),
  pickedUp: (s) => s.pickedUp('a', unitId, orderId, { code: '123456' }),
};
const allowed: Record<Role, readonly string[]> = {
  owner: Object.keys(routes),
  manager: Object.keys(routes),
  pharmacist: Object.keys(routes).filter((r) => r !== 'dispatch'),
  staffNone: [],
  outsider: [],
};

async function code(run: Promise<unknown>): Promise<number | 'ok'> {
  try {
    await run;
    return 'ok';
  } catch (e) {
    return e instanceof AppException ? e.getStatus() : 0;
  }
}

describe('shop order routes by role (PH-46)', () => {
  for (const role of roles) {
    for (const [name, call] of Object.entries(routes)) {
      const may = allowed[role].includes(name);
      it(`${role} ${may ? 'may use' : 'gets 403 for'} ${name}`, async () => {
        const result = await code(call(services(role)));
        if (may) expect(result).not.toBe(403);
        else expect(result).toBe(403);
      });
    }
  }

  it('asks for a reason of 3 to 200 characters on reject and cancel', async () => {
    const s = services('owner');
    for (const body of [
      {},
      { reason: 'no' },
      { reason: 'x'.repeat(201) },
      { reason: 'fine reason', extra: 1 },
    ]) {
      expect(await code(s.reject('a', unitId, orderId, body))).toBe(400);
      expect(await code(s.cancel('a', unitId, orderId, body))).toBe(400);
    }
  });

  it('refuses a bad query', async () => {
    expect(await code(services('owner').list('a', unitId, { status: 'shipped' }))).toBe(400);
    expect(await code(services('owner').list('a', unitId, { limit: 1000 }))).toBe(400);
  });
});

describe('what the shop sees of an order (PH-46)', () => {
  it('has exactly the contract keys and none of the secrets', () => {
    const out = toShopOrder(storedOrder(), 'Asha Rao', member('owner'));
    expect(PharmacyShopOrderSchema.safeParse(out).success).toBe(true);
    expect(Object.keys(out).sort()).toEqual(
      [
        'actions',
        'dispute',
        'partialFill',
        'address',
        'bill',
        'cod',
        'fulfilment',
        'id',
        'items',
        'note',
        'number',
        'patientName',
        'patientPhone',
        'payment',
        'pickupAttemptsLeft',
        'pickupBy',
        'pickupLocked',
        'placedAt',
        'reason',
        'respondBy',
        'settlementEligible',
        'status',
        'statusHistory',
        'updatedAt',
      ].sort(),
    );
    expect(Object.keys(out.payment).sort()).toEqual([
      'method',
      'paidAt',
      'refundedPaise',
      'status',
    ]);
    const text = JSON.stringify(out);
    for (const secret of [
      'SECRET',
      'deliveryOtp',
      'Sealed',
      'idempotency',
      'gatewayOrderId',
      'userId',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(toShopOrderRow(storedOrder(), 'Asha Rao')).sort()).toEqual(
      [
        'fulfilment',
        'id',
        'itemCount',
        'number',
        'patientName',
        'placedAt',
        'respondBy',
        'status',
        'totalPaise',
      ].sort(),
    );
  });

  it('keeps the OTP out even while out for delivery', () => {
    const out = toShopOrder(
      storedOrder({ status: 'out_for_delivery' }),
      'Asha Rao',
      member('owner'),
    );
    expect(JSON.stringify(out)).not.toMatch(/otp/i);
  });

  it('sets the time to answer for a waiting order only', () => {
    expect(respondBy(storedOrder())).toBe('2026-11-27T10:15:00.000Z');
    expect(respondBy(storedOrder({ status: 'accepted' }))).toBeNull();
  });

  it('offers each member the moves the table and their permissions allow', () => {
    expect(shopActions(storedOrder(), member('pharmacist'))).toEqual(['accepted', 'rejected']);
    expect(shopActions(storedOrder(), member('staffNone'))).toEqual([]);
    expect(shopActions(storedOrder({ status: 'accepted' }), member('owner'))).toEqual([
      'packed',
      'cancelled',
    ]);
    // Packing is for orders, handing over for Doqto delivery is for dispatch.
    const packed = storedOrder({ status: 'packed' });
    expect(shopActions(packed, member('manager'))).toEqual(['dispatched']);
    expect(shopActions(packed, member('pharmacist'))).toEqual([]);
    // A pickup order is made ready for the patient, never dispatched.
    expect(
      shopActions(storedOrder({ status: 'packed', fulfilment: 'pickup' }), member('owner')),
    ).toEqual(['ready_for_pickup']);
    expect(
      shopActions(storedOrder({ status: 'packed', fulfilment: 'pickup' }), member('pharmacist')),
    ).toEqual(['ready_for_pickup']);
    expect(
      shopActions(
        storedOrder({ status: 'ready_for_pickup', fulfilment: 'pickup' }),
        member('pharmacist'),
      ),
    ).toEqual(['cancelled', 'picked_up']);
    expect(shopActions(storedOrder({ status: 'dispatched' }), member('owner'))).toEqual([]);
  });
});
