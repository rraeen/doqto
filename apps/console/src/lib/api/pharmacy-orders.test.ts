import {
  PHARMACY_ORDER_STATUSES,
  PHARMACY_ROLE_PERMISSIONS,
  PharmacyShopOrderPageSchema,
  PharmacyShopOrderSchema,
  canTransition,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { createMockPharmacyOrdersClient } from './pharmacy-orders';
import {
  availableActions,
  filterByDate,
  formatTimeLeft,
  inRange,
  msLeft,
  reasonProblem,
  rightsOf,
  urgency,
  type OrderRights,
} from './pharmacy-orders-logic';

const owner = rightsOf({ role: 'owner', permissions: [] });
const manager = rightsOf({ role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.manager] });
const pharmacist = rightsOf({
  role: 'staff',
  permissions: [...PHARMACY_ROLE_PERMISSIONS.pharmacist],
});
const nobody: OrderRights = rightsOf({ role: 'staff', permissions: [] });

describe('role rights', () => {
  it('an owner and a manager may do everything, a pharmacist everything but dispatch', () => {
    expect(owner).toEqual({ orders: true, dispatch: true });
    expect(manager).toEqual({ orders: true, dispatch: true });
    expect(pharmacist).toEqual({ orders: true, dispatch: false });
    expect(nobody).toEqual({ orders: false, dispatch: false });
  });
});

describe('the buttons for each status', () => {
  const buttons = (s: PharmacyOrderStatus, r: OrderRights) => availableActions(s, r);
  const pickupButtons = (s: PharmacyOrderStatus, r: OrderRights) =>
    availableActions(s, r, undefined, 'pickup');

  it('a new order can be accepted or rejected', () => {
    expect(buttons('placed', owner)).toEqual(['accept', 'reject']);
  });
  it('an accepted order can be packed or cancelled', () => {
    expect(buttons('accepted', owner)).toEqual(['pack', 'cancel']);
  });
  it('a packed order can be marked ready for Doqto delivery, and not cancelled by the shop', () => {
    expect(buttons('packed', owner)).toEqual(['dispatch']);
  });
  it('nothing after hand over: Doqto delivers', () => {
    for (const s of [
      'dispatched',
      'out_for_delivery',
      'delivered',
      'rejected',
      'cancelled',
      'expired',
    ] as const) {
      expect(buttons(s, owner)).toEqual([]);
    }
  });
  it('cancel is only offered from accepted, and from ready for pickup', () => {
    for (const s of PHARMACY_ORDER_STATUSES) {
      if (s !== 'accepted' && s !== 'ready_for_pickup') {
        expect(buttons(s, owner)).not.toContain('cancel');
        expect(pickupButtons(s, owner)).not.toContain('cancel');
      }
    }
  });
  it('a pickup order is marked ready (not dispatched), then picked up, by anyone with orders (PH-102)', () => {
    expect(pickupButtons('packed', owner)).toEqual(['ready']);
    expect(pickupButtons('packed', pharmacist)).toEqual(['ready']);
    expect(pickupButtons('ready_for_pickup', pharmacist)).toEqual(['cancel', 'pickedUp']);
    expect(pickupButtons('ready_for_pickup', nobody)).toEqual([]);
    // Never the other way round.
    expect(buttons('packed', owner)).not.toContain('ready');
    expect(buttons('ready_for_pickup', owner)).not.toContain('pickedUp');
    expect(pickupButtons('picked_up', owner)).toEqual([]);
  });
  it('a pharmacist cannot hand over; staff without orders see no buttons', () => {
    expect(buttons('packed', pharmacist)).toEqual([]);
    expect(buttons('placed', pharmacist)).toEqual(['accept', 'reject']);
    for (const s of PHARMACY_ORDER_STATUSES) expect(buttons(s, nobody)).toEqual([]);
  });
  it('every button is a move the status table lets the shop make, and only those', () => {
    const to = {
      accept: 'accepted',
      reject: 'rejected',
      pack: 'packed',
      dispatch: 'dispatched',
      cancel: 'cancelled',
      ready: 'ready_for_pickup',
      pickedUp: 'picked_up',
    } as const;
    for (const s of PHARMACY_ORDER_STATUSES) {
      for (const a of [...buttons(s, owner), ...pickupButtons(s, owner)]) {
        expect(canTransition(s, to[a], 'shop')).toBe(true);
      }
    }
  });
  it('the server list can only narrow the buttons', () => {
    expect(availableActions('placed', owner, ['accepted'])).toEqual(['accept']);
    expect(availableActions('placed', owner, [])).toEqual([]);
  });
});

describe('time left to respond', () => {
  const now = new Date('2026-11-27T10:00:00Z');
  it('counts down in minutes and seconds and stops at zero', () => {
    expect(formatTimeLeft(15 * 60_000)).toBe('15:00');
    expect(formatTimeLeft(65_000)).toBe('1:05');
    expect(formatTimeLeft(-5000)).toBe('0:00');
  });
  it('reads the deadline against the clock', () => {
    expect(msLeft('2026-11-27T10:05:00Z', now)).toBe(5 * 60_000);
    expect(msLeft(null, now)).toBeNull();
  });
  it('warns in the last three minutes and when late', () => {
    expect(urgency(null)).toBe('none');
    expect(urgency(10 * 60_000)).toBe('ok');
    expect(urgency(3 * 60_000)).toBe('urgent');
    expect(urgency(0)).toBe('late');
    expect(urgency(-1)).toBe('late');
  });
});

describe('date filter', () => {
  const now = new Date(2026, 10, 27, 15, 0, 0);
  const at = (d: Date) => d.toISOString();
  it('keeps today since midnight, the last 7 days, or everything', () => {
    expect(inRange(at(new Date(2026, 10, 27, 0, 1)), 'today', now)).toBe(true);
    expect(inRange(at(new Date(2026, 10, 26, 23, 59)), 'today', now)).toBe(false);
    expect(inRange(at(new Date(2026, 10, 21, 16, 0)), '7d', now)).toBe(true);
    expect(inRange(at(new Date(2026, 10, 20, 14, 0)), '7d', now)).toBe(false);
    expect(inRange(at(new Date(2020, 0, 1)), 'all', now)).toBe(true);
    expect(filterByDate([{ placedAt: at(new Date(2020, 0, 1)) }], 'today', now)).toEqual([]);
  });
});

describe('reason check', () => {
  it('needs 3 to 200 characters after trimming', () => {
    expect(reasonProblem('  a ')).toBe('short');
    expect(reasonProblem('abc')).toBeNull();
    expect(reasonProblem('x'.repeat(200))).toBeNull();
    expect(reasonProblem('x'.repeat(201))).toBe('long');
  });
});

describe('the mock orders client', () => {
  const unit = 'a'.repeat(24);
  const make = () => createMockPharmacyOrdersClient({ delayMs: 0 });

  it('answers in the shared shapes, in every status the shop sees, and never has a delivery code', async () => {
    const c = make();
    const page = PharmacyShopOrderPageSchema.parse(await c.list(unit, {}));
    expect(page.total).toBe(17);
    expect(new Set(page.items.map((i) => i.status))).toEqual(
      new Set(PHARMACY_ORDER_STATUSES.filter((s) => s !== 'payment_pending')),
    );
    for (const row of page.items) {
      const o = PharmacyShopOrderSchema.parse(await c.get(unit, row.id));
      expect(JSON.stringify(o)).not.toMatch(/otp|gatewayOrderId|razorpay/i);
    }
  });

  it('filters by status and searches by number or phone', async () => {
    const c = make();
    expect((await c.list(unit, { status: 'placed' })).total).toBe(3);
    expect((await c.list(unit, { q: '4801' })).items.map((i) => i.number)).toEqual([
      'PH-20261127-4801',
    ]);
    expect((await c.list(unit, { q: '+919876500012' })).total).toBeGreaterThan(0);
  });

  it('pages', async () => {
    const c = make();
    for (let i = 0; i < 12; i += 1) c.add('delivered');
    const p1 = await c.list(unit, {});
    expect(p1.items).toHaveLength(20);
    const p2 = await c.list(unit, { cursor: p1.nextCursor });
    expect(p2.items).toHaveLength(9);
    expect(p2.nextCursor).toBeNull();
  });

  it('walks an order through accept, pack and dispatch and writes the history', async () => {
    const c = make();
    const placed = (await c.list(unit, { status: 'placed' })).items[0]!;
    let o = await c.act(unit, placed.id, 'accept');
    expect(o.status).toBe('accepted');
    expect(o.respondBy).toBeNull();
    await c.act(unit, placed.id, 'pack');
    o = await c.act(unit, placed.id, 'dispatch');
    expect(o.status).toBe('dispatched');
    expect(o.statusHistory.map((h) => h.status).slice(-3)).toEqual([
      'accepted',
      'packed',
      'dispatched',
    ]);
    expect(o.actions).toEqual([]);
  });

  describe('pickup orders (PH-102)', () => {
    const CODE = '482913';
    const pickupId = async (c: ReturnType<typeof make>, status: PharmacyOrderStatus) => {
      const rows = (await c.list(unit, { status })).items.filter((r) => r.fulfilment === 'pickup');
      return rows[0]!.id;
    };

    it('walks pack, ready, picked up with the code; eligible once picked up; no address', async () => {
      const c = make();
      const id = await pickupId(c, 'accepted');
      let o = await c.act(unit, id, 'pack');
      expect(o.actions).toEqual(['ready_for_pickup']);
      expect(o.address).toBeNull();
      expect(o.bill.deliveryFeePaise).toBe(0);
      await expect(c.act(unit, id, 'dispatch')).rejects.toMatchObject({ status: 409 });
      o = await c.act(unit, id, 'ready');
      expect(o).toMatchObject({
        status: 'ready_for_pickup',
        pickupAttemptsLeft: 5,
        settlementEligible: false,
      });
      expect(JSON.stringify(o)).not.toContain(CODE);
      o = await c.act(unit, id, 'pickedUp', undefined, CODE);
      expect(o).toMatchObject({ status: 'picked_up', settlementEligible: true });
      expect(PharmacyShopOrderSchema.safeParse(o).success).toBe(true);
    });

    it('counts wrong codes and locks at five, refusing even the right one', async () => {
      const c = make();
      const id = await pickupId(c, 'ready_for_pickup');
      await expect(c.act(unit, id, 'pickedUp', undefined, '12')).rejects.toMatchObject({
        status: 400,
      });
      for (let left = 4; left >= 1; left -= 1) {
        await expect(c.act(unit, id, 'pickedUp', undefined, '000000')).rejects.toMatchObject({
          code: 'OTP_INVALID',
          details: { attemptsLeft: left },
        });
      }
      await expect(c.act(unit, id, 'pickedUp', undefined, '000000')).rejects.toMatchObject({
        code: 'OTP_LOCKED',
      });
      await expect(c.act(unit, id, 'pickedUp', undefined, CODE)).rejects.toMatchObject({
        code: 'OTP_LOCKED',
      });
      expect(await c.get(unit, id)).toMatchObject({
        status: 'ready_for_pickup',
        pickupLocked: true,
      });
    });

    it('a delivery order cannot be marked ready or picked up, and the shop may cancel a ready one', async () => {
      const c = make();
      const packed = (await c.list(unit, { status: 'packed' })).items.find(
        (r) => r.fulfilment !== 'pickup',
      )!;
      await expect(c.act(unit, packed.id, 'ready')).rejects.toMatchObject({ status: 409 });
      const id = await pickupId(c, 'ready_for_pickup');
      const o = await c.act(unit, id, 'cancel', 'Customer asked to cancel');
      expect(o.status).toBe('cancelled');
      expect(o.payment.status).toBe('refund_pending');
    });

    it('cancels an uncollected order after the window, refunding in full', async () => {
      let now = new Date('2026-11-29T10:00:00Z');
      const c = createMockPharmacyOrdersClient({ delayMs: 0, now: () => now });
      const id = await pickupId(c, 'packed');
      await c.act(unit, id, 'ready');
      now = new Date(now.getTime() + 47 * 3_600_000);
      expect((await c.get(unit, id)).status).toBe('ready_for_pickup');
      now = new Date(now.getTime() + 2 * 3_600_000);
      const o = await c.get(unit, id);
      expect(o.status).toBe('cancelled');
      expect(o.statusHistory.at(-1)).toMatchObject({ actor: 'system' });
    });
  });

  it('refuses a move the table forbids, with CONFLICT', async () => {
    const c = make();
    const placed = (await c.list(unit, { status: 'placed' })).items[0]!;
    await expect(c.act(unit, placed.id, 'pack')).rejects.toMatchObject({ status: 409 });
    await expect(c.act(unit, placed.id, 'dispatch')).rejects.toMatchObject({ status: 409 });
    await expect(c.act(unit, placed.id, 'cancel', 'a reason')).rejects.toMatchObject({
      status: 409,
    });
    const delivered = (await c.list(unit, { status: 'delivered' })).items[0]!;
    await expect(c.act(unit, delivered.id, 'accept')).rejects.toMatchObject({ status: 409 });
    await expect(c.act(unit, 'f'.repeat(24), 'accept')).rejects.toMatchObject({ status: 404 });
  });

  it('needs a reason to reject or cancel, and refunds a paid order', async () => {
    const c = make();
    const placed = (await c.list(unit, { status: 'placed' })).items[0]!;
    await expect(c.act(unit, placed.id, 'reject')).rejects.toMatchObject({ status: 400 });
    await expect(c.act(unit, placed.id, 'reject', 'no')).rejects.toMatchObject({ status: 400 });
    const o = await c.act(unit, placed.id, 'reject', 'Out of stock');
    expect(o).toMatchObject({ status: 'rejected', reason: 'Out of stock' });
    expect(o.payment.status).toBe('refund_pending');

    const accepted = (await c.list(unit, { status: 'accepted' })).items[0]!;
    await expect(c.act(unit, accepted.id, 'cancel', '')).rejects.toMatchObject({ status: 400 });
    expect((await c.act(unit, accepted.id, 'cancel', 'Shop closed early')).status).toBe(
      'cancelled',
    );
  });

  it('expires a new order nobody answered in time', async () => {
    let now = new Date('2026-11-27T10:00:00Z');
    const c = createMockPharmacyOrdersClient({ delayMs: 0, now: () => now });
    const first = (await c.list(unit, { status: 'placed' })).items[0]!;
    expect(first.respondBy).not.toBeNull();
    now = new Date(now.getTime() + 20 * 60_000);
    expect((await c.list(unit, { status: 'placed' })).total).toBe(0);
    expect((await c.get(unit, first.id)).status).toBe('expired');
    await expect(c.act(unit, first.id, 'accept')).rejects.toMatchObject({ status: 409 });
  });

  it('can be empty', async () => {
    const c = createMockPharmacyOrdersClient({ delayMs: 0, empty: true });
    expect((await c.list(unit, {})).total).toBe(0);
  });
});
