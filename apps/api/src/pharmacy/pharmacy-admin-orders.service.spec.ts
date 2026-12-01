import {
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PHARMACY_ORDER_STATUSES,
  PharmacyAdminOrderSchema,
  canTransition,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { toAdminOrder, toAdminOrderRow } from './pharmacy-admin-order-presenters';
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';

const admin: PlatformUser = { id: new Types.ObjectId().toHexString(), name: 'Dev Staff' };
const OTP = '482913';
const WRONG = '000000';

interface Row {
  _id: Types.ObjectId;
  status: PharmacyOrderStatus;
  otpAttempts: number;
  otpLockedAt: Date | null;
  [k: string]: unknown;
}

const q = <T>(v: T) => ({ exec: () => Promise.resolve(v) });

function stored(status: PharmacyOrderStatus = 'out_for_delivery'): Row {
  return {
    _id: new Types.ObjectId(),
    number: 'PH-20261127-1234',
    userId: new Types.ObjectId(),
    unitId: new Types.ObjectId(),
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
        strength: null,
        packSize: null,
        image: null,
        qty: 1,
        mrpPaise: 5000,
        pricePaise: 4000,
        gstPercent: 12,
        linePaise: 4000,
        gstIncludedPaise: 429,
      },
    ],
    bill: {
      itemsPaise: 4000,
      deliveryFeePaise: 3000,
      gstIncludedPaise: 429,
      totalPaise: 7000,
      mrpTotalPaise: 5000,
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
    note: null,
    payment: {
      method: 'online',
      status: 'paid',
      gateway: 'demo',
      gatewayOrderId: 'SECRET_GATEWAY',
      amountPaise: 7000,
      paymentId: 'SECRET_PAYMENT',
      paidAt: new Date(),
      refundedPaise: 0,
    },
    status,
    statusHistory: [],
    reason: null,
    deliveryOtpHash: 'SECRET_HASH',
    deliveryOtpSealed: 'SECRET_SEALED',
    otpAttempts: 0,
    otpLockedAt: null,
    idempotencyKey: 'SECRET_KEY',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function setup(
  status: PharmacyOrderStatus = 'out_for_delivery',
  extras: {
    accounts?: { findById: (id: unknown) => { exec: () => Promise<unknown> } };
    email?: { send: jest.Mock };
  } = {},
) {
  const row = stored(status);
  const audits: Record<string, unknown>[] = [];
  const get = (id: unknown) => (String(id) === String(row._id) ? row : null);
  const orderModel = {
    findById: (id: unknown) => q(get(id) ? { ...row } : null),
    find: () => ({ sort: () => ({ skip: () => ({ limit: () => q([{ ...row }]) }) }) }),
    countDocuments: () => q(1),
    // The conditions the service uses, applied in one step like a database update.
    findOneAndUpdate: (
      f: { _id: unknown; status?: string; otpLockedAt?: unknown; otpAttempts?: { $lt: number } },
      u: { $inc?: { otpAttempts: number }; $set?: Record<string, unknown> },
    ) => {
      const r = get(f._id);
      if (!r) return q(null);
      if (f.status !== undefined && r.status !== f.status) return q(null);
      if (f.otpLockedAt === null && r.otpLockedAt !== null) return q(null);
      if (f.otpLockedAt && typeof f.otpLockedAt === 'object' && r.otpLockedAt === null)
        return q(null);
      if (f.otpAttempts && !(r.otpAttempts < f.otpAttempts.$lt)) return q(null);
      if (u.$inc) r.otpAttempts += u.$inc.otpAttempts;
      Object.assign(r, u.$set);
      return q({ ...r });
    },
  };
  const ordersService = {
    verifyDeliveryOtp: (_o: unknown, code: string) => code === OTP,
    moveTo: (
      o: { _id: unknown; status: PharmacyOrderStatus },
      to: PharmacyOrderStatus,
      actor: 'doqto_delivery',
      opts: { set?: Record<string, unknown>; where?: Record<string, unknown> } = {},
    ) => {
      if (!canTransition(o.status, to, actor)) {
        return Promise.reject(new AppException(409, 'CONFLICT', 'cannot move'));
      }
      const r = get(o._id);
      if (
        !r ||
        r.status !== o.status ||
        (opts.where && 'otpLockedAt' in opts.where && r.otpLockedAt !== null)
      ) {
        return Promise.reject(new AppException(409, 'CONFLICT', 'changed'));
      }
      r.status = to;
      Object.assign(r, opts.set);
      return Promise.resolve({ ...r });
    },
    release: (o: { _id: unknown; status: PharmacyOrderStatus }, to: PharmacyOrderStatus) =>
      ordersService.moveTo(o, to, 'doqto_delivery'),
  };
  const audit = { record: (e: Record<string, unknown>) => (audits.push(e), Promise.resolve()) };
  const users = { find: () => q([]) };
  const ledger = {
    entriesFor: () =>
      Promise.resolve([{ type: 'sale', amountPaise: 4000, at: new Date(), key: 'SECRET_KEY' }]),
  };
  const invoices = { findOne: () => ({ lean: () => q({ number: 'INV-1' }) }) };
  const viewLogs: Record<string, unknown>[] = [];
  const viewLogModel = {
    create: (row: Record<string, unknown>) => {
      viewLogs.push(row);
      return Promise.resolve(row);
    },
  };
  const service = new PharmacyAdminOrdersService(
    orderModel as never,
    users as never,
    ordersService as never,
    audit as never,
    ledger as never,
    invoices as never,
    viewLogModel as never,
    undefined,
    extras.accounts as never,
    extras.email as never,
  );
  return { service, row, audits, viewLogs, id: row._id.toHexString() };
}

const code = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: unknown) => e,
  )) as AppException | null;

describe('PharmacyAdminOrdersService delivery (PH-50)', () => {
  it('takes a dispatched order out for delivery, once, and records the staff member and the audit entry', async () => {
    const t = setup('dispatched');
    const out = await t.service.outForDelivery(admin, t.id);
    expect(out.status).toBe('out_for_delivery');
    expect(String(t.row['deliveryStaffId'])).toBe(admin.id);
    expect(out.deliveredByName).toBe('Dev');
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({
      actorUserId: admin.id,
      action: 'pharmacy.order_out_for_delivery',
      entity: 'pharmacyOrder',
    });
    expect(JSON.stringify(t.audits)).toContain('PH-20261127-1234');
    expect(JSON.stringify(t.audits)).not.toMatch(/Vitamin|Lake Road|9876543210|482913/);
    expect((await code(t.service.outForDelivery(admin, t.id)))?.getStatus()).toBe(409);
    expect(t.audits).toHaveLength(1);
  });

  it('delivers with the right code, sets deliveredAt, audits, and refuses a second delivery', async () => {
    const t = setup();
    const done = await t.service.deliver(admin, t.id, { otp: OTP });
    expect(done).toMatchObject({
      status: 'delivered',
      settlementEligible: true,
      otpAttemptsLeft: null,
    });
    expect(t.row['deliveredAt']).toBeInstanceOf(Date);
    expect(t.audits[0]).toMatchObject({ action: 'pharmacy.order_delivered' });
    const again = await code(t.service.deliver(admin, t.id, { otp: OTP }));
    expect(again).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(t.audits).toHaveLength(1);
  });

  it('records handover on the delivery audit entry, with the rider first name (DL-02)', async () => {
    const t = setup();
    const done = await t.service.deliver(admin, t.id, {
      otp: OTP,
      receivedBy: 'Ramesh',
      relation: 'neighbour',
    });
    expect(done.deliveredTo).toEqual({ receivedBy: 'Ramesh', relation: 'neighbour' });
    expect(done.deliveredByName).toBe('Dev');
    expect(t.audits[0]).toMatchObject({
      action: 'pharmacy.order_delivered',
      after: {
        deliveredTo: { receivedBy: 'Ramesh', relation: 'neighbour' },
        deliveredByName: 'Dev',
      },
    });
  });

  it('stores who received the order when a handover is given, and returns it (DL-01)', async () => {
    const t = setup();
    const done = await t.service.deliver(admin, t.id, {
      otp: OTP,
      receivedBy: 'Ramesh',
      relation: 'neighbour',
      note: 'Left at the door',
    });
    const expected = { receivedBy: 'Ramesh', relation: 'neighbour', note: 'Left at the door' };
    expect(t.row['deliveredTo']).toEqual(expected);
    expect(done).toMatchObject({ status: 'delivered', deliveredTo: expected });
  });

  it('leaves deliveredTo empty when no handover is given (DL-01)', async () => {
    const t = setup();
    const done = await t.service.deliver(admin, t.id, { otp: OTP });
    expect(t.row['deliveredTo']).toBeUndefined();
    expect(done.deliveredTo).toBeNull();
  });

  it('does not store the handover on a wrong code (DL-01)', async () => {
    const t = setup();
    const e = await code(t.service.deliver(admin, t.id, { otp: WRONG, receivedBy: 'Ramesh' }));
    expect(e).toMatchObject({ code: 'OTP_INVALID' });
    expect(t.row['deliveredTo']).toBeUndefined();
    expect(t.row.status).toBe('out_for_delivery');
  });

  it('refuses a phone number in the handover text and leaves the order out for delivery (DL-01)', async () => {
    const t = setup();
    for (const body of [
      { otp: OTP, receivedBy: 'call 98765 43210' },
      { otp: OTP, note: '98765-43210' },
      { otp: OTP, relation: 'friend' },
      { otp: OTP, receivedBy: 'a'.repeat(81) },
    ]) {
      expect(await code(t.service.deliver(admin, t.id, body))).toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(t.row.status).toBe('out_for_delivery');
    expect(t.row.otpAttempts).toBe(0);
    expect(t.row['deliveredTo']).toBeUndefined();
  });

  it('delivers exactly once when two staff submit the right code together', async () => {
    const t = setup();
    const results = await Promise.allSettled([
      t.service.deliver(admin, t.id, { otp: OTP }),
      t.service.deliver({ ...admin, id: new Types.ObjectId().toHexString() }, t.id, { otp: OTP }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('counts wrong codes, tells how many are left, locks at the limit and refuses even the right code after', async () => {
    const t = setup();
    for (let n = 1; n < PHARMACY_DELIVERY_OTP_ATTEMPTS; n += 1) {
      const e = await code(t.service.deliver(admin, t.id, { otp: WRONG }));
      expect(e).toMatchObject({
        status: 400,
        code: 'OTP_INVALID',
        details: { attemptsLeft: PHARMACY_DELIVERY_OTP_ATTEMPTS - n },
      });
    }
    expect((await t.service.one(t.id)).otpAttemptsLeft).toBe(1);
    const last = await code(t.service.deliver(admin, t.id, { otp: WRONG }));
    expect(last).toMatchObject({ status: 400, code: 'OTP_LOCKED' });
    expect(t.row.otpAttempts).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    expect(t.row.otpLockedAt).toBeInstanceOf(Date);
    expect((await t.service.one(t.id)).otpAttemptsLeft).toBe(0);
    // The right code is refused while locked, and wrong ones are not counted past the limit.
    expect(await code(t.service.deliver(admin, t.id, { otp: OTP }))).toMatchObject({
      code: 'OTP_LOCKED',
    });
    await code(t.service.deliver(admin, t.id, { otp: WRONG }));
    expect(t.row.otpAttempts).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    expect(t.row.status).toBe('out_for_delivery');
    expect(t.audits.map((a) => a['action'])).toEqual(['pharmacy.order_otp_locked']);
  });

  it('unlocks with a reason, audits it, and then the right code works', async () => {
    const t = setup();
    for (let n = 0; n < PHARMACY_DELIVERY_OTP_ATTEMPTS; n += 1)
      await code(t.service.deliver(admin, t.id, { otp: WRONG }));
    expect((await code(t.service.unlockOtp(admin, t.id, { reason: 'x' })))?.getStatus()).toBe(400);
    const open = await t.service.unlockOtp(admin, t.id, { reason: 'Patient confirmed by phone' });
    expect(open.otpAttemptsLeft).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    expect(t.audits.at(-1)).toMatchObject({
      action: 'pharmacy.order_otp_unlock',
      after: { reason: 'Patient confirmed by phone' },
    });
    // Not locked any more: nothing to unlock.
    expect(
      (await code(t.service.unlockOtp(admin, t.id, { reason: 'Again please' })))?.getStatus(),
    ).toBe(409);
    expect((await t.service.deliver(admin, t.id, { otp: OTP })).status).toBe('delivered');
  });

  it('tells the delivery person when a locked order is unlocked (SP-01)', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const staffId = new Types.ObjectId();
    const t = setup('out_for_delivery', {
      email: { send },
      accounts: {
        findById: () => ({
          exec: async () => ({ email: 'rider@example.com', language: 'en', phone: undefined }),
        }),
      },
    });
    t.row.deliveryStaffId = staffId;
    t.row.otpLockedAt = new Date();
    t.row.otpAttempts = PHARMACY_DELIVERY_OTP_ATTEMPTS;
    await t.service.unlockOtp(admin, t.id, { reason: 'Patient confirmed by phone' });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'rider@example.com',
        templateKey: 'pharmacy_delivery_unlocked',
      }),
    );
  });

  it('refuses a code that is not 6 digits and an order that is not out for delivery', async () => {
    const t = setup();
    for (const otp of ['12345', '1234567', 'abcdef', '']) {
      expect((await code(t.service.deliver(admin, t.id, { otp })))?.getStatus()).toBe(400);
    }
    expect((await code(t.service.deliver(admin, t.id, { otp: OTP, extra: 1 })))?.getStatus()).toBe(
      400,
    );
    expect(t.row.otpAttempts).toBe(0);
    for (const status of ['placed', 'accepted', 'packed', 'dispatched', 'cancelled'] as const) {
      const o = setup(status);
      expect(await code(o.service.deliver(admin, o.id, { otp: OTP }))).toMatchObject({
        status: 409,
      });
    }
    expect((await code(t.service.one('nope')))?.getStatus()).toBe(404);
  });

  it('force-cancels where the table lets Doqto, with a reason, and audits it', async () => {
    const t = setup('dispatched');
    const out = await t.service.cancel(admin, t.id, { reason: 'Patient not reachable' });
    expect(out.status).toBe('cancelled');
    expect(t.audits[0]).toMatchObject({
      action: 'pharmacy.order_cancel',
      after: { reason: 'Patient not reachable' },
    });
    expect((await code(t.service.cancel(admin, t.id, { reason: 'Once more' })))?.getStatus()).toBe(
      409,
    );
    expect((await code(t.service.cancel(admin, t.id, { reason: 'no' })))?.getStatus()).toBe(400);
  });

  it('shows the support picture: attempts, refunds, ledger and invoice, no ids or keys', async () => {
    const t = setup('delivered');
    Object.assign(t.row.payment as object, {
      previousGatewayOrderIds: ['old_gw_1'],
      refunds: [
        {
          key: 'SECRET_KEY',
          amountPaise: 1000,
          reason: 'damaged',
          status: 'processed',
          refundId: 'rf_SECRET',
          at: new Date(),
        },
      ],
    });
    const out = await t.service.one(t.id);
    expect(PharmacyAdminOrderSchema.safeParse(out).success).toBe(true);
    expect(out.support).toMatchObject({
      paymentAttempts: 2,
      paidPaise: 7000,
      invoiceNumber: 'INV-1',
      refunds: [{ amountPaise: 1000, status: 'processed', reason: 'damaged' }],
      ledger: [{ type: 'sale', amountPaise: 4000 }],
    });
    expect(Object.keys(out.support?.refunds[0] ?? {}).sort()).toEqual([
      'amountPaise',
      'at',
      'reason',
      'status',
    ]);
    expect(JSON.stringify(out)).not.toMatch(/SECRET|old_gw/);
  });

  it('searches by order number or phone, and audits writes but not reads', async () => {
    const t = setup('dispatched');
    const page = await t.service.list({ q: '+919876' });
    expect(page.items[0]?.patientPhone).toBe('+919876543210');
    await t.service.one(t.id);
    expect(t.audits).toHaveLength(0);
    await t.service.cancel(admin, t.id, { reason: 'Support request' });
    expect(t.audits).toHaveLength(1);
  });

  it('allows every move of actor doqto_delivery and no other, for every status pair', async () => {
    for (const from of PHARMACY_ORDER_STATUSES) {
      const t = setup(from);
      const expected = PHARMACY_ORDER_STATUSES.filter((to) =>
        canTransition(from, to, 'doqto_delivery'),
      );
      const offered = (await t.service.one(t.id)).actions;
      expect(offered).toEqual(
        expected.filter((to) => to !== 'ready_for_pickup' && to !== 'picked_up'),
      );
    }
  });
});

describe('support opens an order (SP-02)', () => {
  const support: PlatformUser = {
    id: new Types.ObjectId().toHexString(),
    name: 'Support',
    roles: ['support'],
    permissions: ['orders.read', 'orders.cancel', 'pii.phone', 'pii.address'],
  };
  const noPii: PlatformUser = {
    id: new Types.ObjectId().toHexString(),
    name: 'Verifier',
    roles: ['verifier'],
    permissions: ['applications.read'],
  };

  it('masks the phone until reveal, and logs only when the caller may see it (SP-02)', async () => {
    const t = setup('delivered');
    t.row.statusHistory = [
      {
        status: 'delivered',
        at: new Date('2026-11-28T08:00:00.000Z'),
        actor: 'doqto_delivery',
        note: null,
      },
    ] as never;
    (t.row as { deliveredTo?: unknown }).deliveredTo = {
      receivedBy: 'Meena',
      relation: 'family',
      note: 'At the door',
    };

    const hidden = await t.service.one(t.id, support, {});
    expect(hidden.patientPhone).toBe('+91******3210');
    expect(hidden.address?.line1).toBe('***');
    expect(hidden.address?.city).toBe('Lucknow');
    expect(hidden.address?.pincode).toBe('226001');
    expect(hidden.statusHistory).toEqual([
      expect.objectContaining({
        status: 'delivered',
        at: '2026-11-28T08:00:00.000Z',
        actor: 'doqto_delivery',
      }),
    ]);
    expect(hidden.deliveredTo).toMatchObject({ receivedBy: 'Meena', relation: 'family' });
    expect(t.viewLogs).toEqual([]);

    const shown = await t.service.one(t.id, support, { reveal: 'phone' });
    expect(shown.patientPhone).toBe('+919876543210');
    expect(shown.address?.line1).toBe('***');
    expect(t.viewLogs).toEqual([
      expect.objectContaining({ accountId: support.id, orderId: t.id, field: 'phone' }),
    ]);

    const place = await t.service.one(t.id, support, { reveal: 'address' });
    expect(place.address?.line1).toBe('12 Lake Road');
    expect(place.patientPhone).toBe('+91******3210');
    expect(t.viewLogs).toHaveLength(2);
    expect(t.viewLogs[1]).toMatchObject({ field: 'address' });

    const denied = await t.service.one(t.id, noPii, { reveal: 'phone' });
    expect(denied.patientPhone).toBe('+91******3210');
    expect(t.viewLogs).toHaveLength(2);
  });
});

describe('what Doqto staff see of an order (PH-50)', () => {
  const doc = () => stored() as unknown as PharmacyOrderDocument;

  it('has exactly the contract keys and no secret, even out for delivery', () => {
    const out = toAdminOrder(doc(), 'Asha Rao');
    expect(PharmacyAdminOrderSchema.safeParse(out).success).toBe(true);
    expect(Object.keys(out).sort()).toEqual(
      [
        'actions',
        'assignments',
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
        'otpAttemptsLeft',
        'otpLocked',
        'dispatchedAt',
        'deliveredAt',
        'deliveredByName',
        'deliveredTo',
        'patientName',
        'patientPhone',
        'payment',
        'placedAt',
        'reason',
        'settlementEligible',
        'shop',
        'status',
        'statusHistory',
        'support',
        'updatedAt',
      ].sort(),
    );
    const text = JSON.stringify(out);
    for (const secret of [
      'SECRET',
      'deliveryOtp',
      'Sealed',
      'otpLockedAt',
      'gatewayOrderId',
      'paymentId',
      'userId',
      'idempotency',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(toAdminOrderRow(doc(), 'Asha Rao')).sort()).toEqual(
      [
        'id',
        'itemCount',
        'number',
        'patientName',
        'patientPhone',
        'dispatchedAt',
        'deliveredAt',
        'otpLocked',
        'pincode',
        'placedAt',
        'respondBy',
        'shopName',
        'status',
        'totalPaise',
      ].sort(),
    );
    expect(toAdminOrderRow(doc(), 'Asha Rao')).toMatchObject({
      pincode: '226001',
      shopName: 'Shop',
    });
  });
});
