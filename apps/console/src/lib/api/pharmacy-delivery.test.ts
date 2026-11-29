import { ApiError } from '@doqto/api-client';
import {
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PHARMACY_ORDER_STATUSES,
  PharmacyAdminOrderPageSchema,
  PharmacyAdminOrderSchema,
  canTransition,
  type PharmacyAdminOrder,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { createMockPharmacyDeliveryClient } from './pharmacy-delivery';
import {
  cleanOtpInput,
  deliveryActions,
  deliveryError,
  isLate,
  isOtpLocked,
  isToday,
  oldestFirst,
  otpProblem,
  timeSince,
} from './pharmacy-delivery-logic';

const NOW = new Date(2026, 10, 28, 12, 0, 0);
const make = () => createMockPharmacyDeliveryClient({ delayMs: 0, now: () => NOW });

const order = (
  status: PharmacyOrderStatus,
  otpAttemptsLeft: number | null = null,
): Pick<PharmacyAdminOrder, 'status' | 'actions' | 'otpAttemptsLeft'> => ({
  status,
  // The server lists the moves the table gives `doqto_delivery`.
  actions: PHARMACY_ORDER_STATUSES.filter((to) => canTransition(status, to, 'doqto_delivery')),
  otpAttemptsLeft,
});

describe('the buttons for each status', () => {
  it('a handed over order can be started or cancelled, not delivered', () => {
    expect(deliveryActions(order('dispatched'))).toEqual(['start', 'cancel']);
  });
  it('an order on the way can be delivered (with the code) or cancelled', () => {
    expect(deliveryActions(order('out_for_delivery', 5))).toEqual(['deliver', 'cancel']);
    expect(deliveryActions(order('out_for_delivery', 2))).toEqual(['deliver', 'cancel']);
  });
  it('a locked code shows unlock and cancel but no delivery', () => {
    const locked = order('out_for_delivery', 0);
    expect(isOtpLocked(locked)).toBe(true);
    expect(deliveryActions(locked)).toEqual(['unlock', 'cancel']);
  });
  it('a new, accepted or packed order can only be cancelled by support', () => {
    expect(deliveryActions(order('placed'))).toEqual(['cancel']);
    expect(deliveryActions(order('accepted'))).toEqual(['cancel']);
    expect(deliveryActions(order('packed'))).toEqual(['cancel']);
  });
  it('an unpaid or finished order has no buttons', () => {
    for (const s of ['payment_pending', 'delivered', 'cancelled', 'rejected', 'expired'] as const) {
      expect(deliveryActions(order(s))).toEqual([]);
    }
  });
  it('every button is a move the table gives Doqto delivery, and the server list can only narrow them', () => {
    for (const s of PHARMACY_ORDER_STATUSES) {
      const o = order(s, s === 'out_for_delivery' ? 3 : null);
      for (const a of deliveryActions(o)) {
        const to = { start: 'out_for_delivery', deliver: 'delivered', cancel: 'cancelled' }[
          a as string
        ];
        if (to) expect(canTransition(s, to as PharmacyOrderStatus, 'doqto_delivery')).toBe(true);
      }
    }
    expect(deliveryActions({ ...order('dispatched'), actions: [] })).toEqual([]);
    expect(deliveryActions({ ...order('dispatched'), actions: ['cancelled'] })).toEqual(['cancel']);
  });
});

describe('time and codes', () => {
  it('says how long ago in minutes, hours and days', () => {
    const ago = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
    expect(timeSince(ago(5), NOW).text).toBe('5 min');
    expect(timeSince(ago(60), NOW).text).toBe('1 h');
    expect(timeSince(ago(130), NOW).text).toBe('2 h 10 min');
    expect(timeSince(ago(3 * 24 * 60), NOW)).toEqual({ unit: 'd', text: '3 d' });
    expect(timeSince(new Date(NOW.getTime() + 5000).toISOString(), NOW).text).toBe('0 min');
  });
  it('flags an order waiting more than 45 minutes', () => {
    expect(isLate(new Date(NOW.getTime() - 44 * 60_000).toISOString(), NOW)).toBe(false);
    expect(isLate(new Date(NOW.getTime() - 46 * 60_000).toISOString(), NOW)).toBe(true);
  });
  it('works the oldest first, and knows today', () => {
    expect(
      oldestFirst([{ placedAt: '2026-11-28T02:00:00Z' }, { placedAt: '2026-11-28T01:00:00Z' }]),
    ).toEqual([{ placedAt: '2026-11-28T01:00:00Z' }, { placedAt: '2026-11-28T02:00:00Z' }]);
    expect(isToday(new Date(2026, 10, 28, 0, 1).toISOString(), NOW)).toBe(true);
    expect(isToday(new Date(2026, 10, 27, 23, 59).toISOString(), NOW)).toBe(false);
  });
  it('accepts exactly six digits and cleans what is typed', () => {
    expect(otpProblem('')).toBe('empty');
    expect(otpProblem('12345')).toBe('format');
    expect(otpProblem('1234567')).toBe('format');
    expect(otpProblem('12a456')).toBe('format');
    expect(otpProblem('123456')).toBeNull();
    expect(cleanOtpInput('12 3-4a56789')).toBe('123456');
  });
  it('names the errors the delivery routes answer with', () => {
    const e = (status: number, code: ConstructorParameters<typeof ApiError>[1], d = {}) =>
      new ApiError(status, code, 'x', d);
    expect(deliveryError(e(400, 'OTP_INVALID', { attemptsLeft: 3 }))).toEqual({
      kind: 'otp_invalid',
      attemptsLeft: 3,
    });
    expect(deliveryError(e(400, 'OTP_LOCKED'))).toEqual({ kind: 'otp_locked' });
    expect(deliveryError(e(409, 'CONFLICT'))).toEqual({ kind: 'conflict' });
    expect(deliveryError(e(403, 'FORBIDDEN'))).toEqual({ kind: 'forbidden' });
    expect(deliveryError(e(404, 'NOT_FOUND'))).toEqual({ kind: 'not_found' });
    expect(deliveryError(e(400, 'VALIDATION_FAILED'))).toEqual({ kind: 'invalid' });
    expect(deliveryError(new Error('down'))).toEqual({ kind: 'other' });
  });
});

describe('the mock delivery client', () => {
  const idOf = async (c: ReturnType<typeof make>, status: PharmacyOrderStatus, locked = false) => {
    for (const o of c.orders) {
      if (o.status === status && isOtpLocked(o) === locked) return o.id;
    }
    throw new Error('no such order');
  };

  it('answers in the shared shapes, unpaid orders included, and never has the code', async () => {
    const c = make();
    const page = PharmacyAdminOrderPageSchema.parse(await c.list({}));
    expect(page.total).toBe(13);
    expect(page.items.some((r) => r.status === 'payment_pending')).toBe(true);
    for (const r of page.items) {
      const o = PharmacyAdminOrderSchema.parse(await c.get(r.id));
      expect(JSON.stringify(o)).not.toMatch(/123456|otp"|deliveryOtp/i);
    }
  });

  it('filters by status and searches by order number or phone', async () => {
    const c = make();
    expect((await c.list({ status: 'dispatched' })).total).toBe(4);
    expect((await c.list({ q: '5101' })).items.map((r) => r.status)).toEqual(['payment_pending']);
    expect((await c.list({ q: '+919876500012' })).total).toBeGreaterThan(0);
  });

  it('follows the status table for Doqto delivery', async () => {
    const c = make();
    const dispatched = await idOf(c, 'dispatched');
    await expect(c.deliver(dispatched, '123456')).rejects.toMatchObject({ status: 409 });
    const started = await c.start(dispatched);
    expect(started.status).toBe('out_for_delivery');
    expect(started.otpAttemptsLeft).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    expect(started.statusHistory.at(-1)).toMatchObject({
      status: 'out_for_delivery',
      actor: 'doqto_delivery',
    });
    await expect(c.start(dispatched)).rejects.toMatchObject({ status: 409 });
    await expect(c.start(await idOf(c, 'packed'))).rejects.toMatchObject({ status: 409 });
    await expect(c.start('f'.repeat(24))).rejects.toMatchObject({ status: 404 });
  });

  it('a wrong code counts; the fifth wrong code locks, and then even the right code is refused', async () => {
    const c = make();
    const id = await idOf(c, 'out_for_delivery');
    for (let i = 1; i <= PHARMACY_DELIVERY_OTP_ATTEMPTS; i += 1) {
      await expect(c.deliver(id, '000000')).rejects.toMatchObject({
        code: 'OTP_INVALID',
        details: { attemptsLeft: PHARMACY_DELIVERY_OTP_ATTEMPTS - i },
      });
    }
    expect((await c.get(id)).otpAttemptsLeft).toBe(0);
    await expect(c.deliver(id, '123456')).rejects.toMatchObject({ code: 'OTP_LOCKED' });
    expect((await c.get(id)).status).toBe('out_for_delivery');
  });

  it('a malformed code is refused before it counts', async () => {
    const c = make();
    const id = await idOf(c, 'out_for_delivery');
    await expect(c.deliver(id, '12')).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    expect((await c.get(id)).otpAttemptsLeft).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
  });

  it('unlocking needs a reason and a locked order, and lets the code work again', async () => {
    const c = make();
    const locked = await idOf(c, 'out_for_delivery', true);
    await expect(c.unlock(locked, '')).rejects.toMatchObject({ status: 400 });
    await expect(c.unlock(locked, 'no')).rejects.toMatchObject({ status: 400 });
    const open = await idOf(c, 'out_for_delivery');
    await expect(c.unlock(open, 'not locked at all')).rejects.toMatchObject({ status: 409 });
    const unlocked = await c.unlock(locked, 'Patient was at the door, code mistyped');
    expect(unlocked.otpAttemptsLeft).toBe(PHARMACY_DELIVERY_OTP_ATTEMPTS);
    const done = await c.deliver(locked, '123456');
    expect(done).toMatchObject({
      status: 'delivered',
      settlementEligible: true,
      otpAttemptsLeft: null,
    });
  });

  it('a code works once: a delivered order cannot be delivered again', async () => {
    const c = make();
    const id = await idOf(c, 'out_for_delivery');
    await c.deliver(id, '123456');
    await expect(c.deliver(id, '123456')).rejects.toMatchObject({ status: 409 });
    await expect(c.cancel(id, 'too late now')).rejects.toMatchObject({ status: 409 });
  });

  it('cancels with a reason from the states the table allows, and starts a refund for a paid order', async () => {
    const c = make();
    const packed = await idOf(c, 'packed');
    await expect(c.cancel(packed, '')).rejects.toMatchObject({ status: 400 });
    const o = await c.cancel(packed, 'Shop closed for the day');
    expect(o).toMatchObject({ status: 'cancelled', reason: 'Shop closed for the day' });
    expect(o.payment.status).toBe('refund_pending');
    await expect(c.cancel(await idOf(c, 'payment_pending'), 'unpaid one')).rejects.toMatchObject({
      status: 409,
    });
  });
});
