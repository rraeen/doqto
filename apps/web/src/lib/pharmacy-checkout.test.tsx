import type { CreatePharmacyOrderRequest, PharmacyAddress } from '@doqto/shared';
import { IDEMPOTENCY_KEY_REGEX } from '@doqto/shared';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { mockPharmacyProduct, resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import {
  mockAgeOrder,
  mockOrderConfig,
  mockOrderCount,
  resetOrderMock,
} from '@/mocks/handlers-pharmacy-orders';
import { env } from '@/lib/env';
import { requestOtp, verifyOtp } from './api/auth';
import { ApiError, isApiError } from './api/errors';
import * as api from './api/pharmacy';
import * as orders from './api/pharmacy-orders';
import {
  checkoutProblemOf,
  clearCheckoutAttempt,
  idempotencyKeyFor,
  newIdempotencyKey,
} from './pharmacy-checkout';

vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const flag = env as { pharmacyEnabled: boolean };
const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  flag.pharmacyEnabled = true;
  resetMockDb();
  resetPharmacyMock();
  resetAddressMock();
  resetOrderMock();
  clearCheckoutAttempt();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SHOP_A = 'sharma-medical-store';
const GUPTA = 'gupta-dawakhana';

async function signIn() {
  await requestOtp('+919876543210');
  const { user } = (await verifyOtp({ phone: '+919876543210', code: '123456' })) as unknown as {
    user?: { id: string };
  };
  return user?.id ?? '';
}

async function product(shop: string, name: string) {
  const page = await api.listPharmacyProducts(shop, { limit: 50 });
  const found = page.items.find((p) => p.name === name);
  if (!found) throw new Error(`no ${name} in ${shop}`);
  return found;
}

async function address(pincode = '243001'): Promise<PharmacyAddress> {
  return api.createMyAddress({
    label: 'Home',
    name: 'Asha Verma',
    phone: '+919876543210',
    line1: '12 MG Road',
    line2: null,
    city: 'Bareilly',
    state: 'Uttar Pradesh',
    pincode,
    isDefault: false,
  });
}

/** A signed-in patient with a delivery address and 6 x Paracetamol (Rs 162, above the minimum) in the cart. */
async function ready(qty = 6) {
  await signIn();
  const home = await address();
  const para = await product(SHOP_A, 'Paracetamol 500 mg');
  const cart = await api.addPharmacyCartItem({ productId: para.id, qty });
  const body = (patch: Partial<CreatePharmacyOrderRequest> = {}): CreatePharmacyOrderRequest => ({
    fulfilment: 'delivery',
    addressId: home.id,
    phone: '+919876543210',
    paymentMethod: 'online',
    expectedTotalPaise: cart.bill.totalPaise,
    ...patch,
  });
  return { home, para, cart, body };
}

const errorOf = async (p: Promise<unknown>): Promise<ApiError> => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
};

describe('the idempotency key', () => {
  it('is valid for the API', () => {
    expect(IDEMPOTENCY_KEY_REGEX.test(newIdempotencyKey())).toBe(true);
  });
  it('is the same for the same request and new for a changed one', () => {
    const base: CreatePharmacyOrderRequest = {
      fulfilment: 'delivery',
      addressId: 'a'.repeat(24),
      phone: '+919876543210',
      paymentMethod: 'online',
      expectedTotalPaise: 16200,
    };
    const first = idempotencyKeyFor(base);
    expect(idempotencyKeyFor(base)).toBe(first);
    const changed = idempotencyKeyFor({ ...base, expectedTotalPaise: 17200 });
    expect(changed).not.toBe(first);
    clearCheckoutAttempt();
    expect(idempotencyKeyFor(base)).not.toBe(first);
  });
});

describe('checkoutProblemOf', () => {
  const api409 = (code: string, details: Record<string, unknown>) =>
    new ApiError(409, code as never, 'x', details);
  it('reads each checkout error with its details', () => {
    const bill = {
      itemsPaise: 1,
      deliveryFeePaise: 0,
      gstIncludedPaise: 0,
      totalPaise: 1,
      mrpTotalPaise: 1,
      freeDeliveryApplied: false,
      amountToFreeDeliveryPaise: null,
      minOrderPaise: 0,
      amountToMinimumPaise: 0,
    };
    expect(
      checkoutProblemOf(api409('PRICE_CHANGED', { expectedTotalPaise: 1, newTotalPaise: 2, bill }))
        .kind,
    ).toBe('price_changed');
    expect(
      checkoutProblemOf(
        api409('OUT_OF_STOCK', {
          items: [{ productId: 'a'.repeat(24), name: 'X', availableQty: 0 }],
        }),
      ).kind,
    ).toBe('out_of_stock');
    expect(
      checkoutProblemOf(api409('NOT_SERVICEABLE', { reason: 'pincode_not_served' })).kind,
    ).toBe('not_serviceable');
    expect(
      checkoutProblemOf(api409('BELOW_MINIMUM', { minOrderPaise: 100, amountToMinimumPaise: 50 }))
        .kind,
    ).toBe('below_minimum');
    expect(checkoutProblemOf(api409('SHOP_CLOSED', {})).kind).toBe('shop_closed');
    expect(checkoutProblemOf(api409('CONFLICT', {})).kind).toBe('conflict');
    expect(checkoutProblemOf(new TypeError('Failed to fetch')).kind).toBe('network');
    expect(checkoutProblemOf(new Error('x')).kind).toBe('other');
    // A known code with details that do not fit is still a clear "other", never a crash.
    expect(checkoutProblemOf(api409('PRICE_CHANGED', {})).kind).toBe('other');
  });
});

describe('mock checkout rules', () => {
  it('places an order from the cart with the server total, takes the stock and spends the cart', async () => {
    const { body, para, cart } = await ready();
    const before = mockPharmacyProduct(para.id)!.stockNow;
    const res = await orders.createPharmacyOrder(body(), newIdempotencyKey());
    expect(res.order.status).toBe('payment_pending');
    expect(res.order.bill.totalPaise).toBe(cart.bill.totalPaise);
    expect(res.order.items[0]).toMatchObject({ qty: 6, pricePaise: 2700 });
    expect(res.order.address?.pincode).toBe('243001');
    expect(res.payment).toMatchObject({ provider: 'demo', amount: cart.bill.totalPaise });
    expect(mockPharmacyProduct(para.id)!.stockNow).toBe(before - 6);
    expect((await api.getPharmacyCart()).itemCount).toBe(0);
  });

  it('the same key and body is one order; the same key with another body is a conflict', async () => {
    const { body } = await ready();
    const key = newIdempotencyKey();
    const a = await orders.createPharmacyOrder(body(), key);
    const b = await orders.createPharmacyOrder(body(), key);
    expect(b.order.id).toBe(a.order.id);
    const user = (await import('@/mocks/db')).sessionUser()!;
    expect(mockOrderCount(user.id)).toBe(1);
    const err = await errorOf(orders.createPharmacyOrder(body({ note: 'different' }), key));
    expect(err.code).toBe('CONFLICT');
  });

  it('refuses a missing or malformed key, an empty cart and an unknown address', async () => {
    const { body } = await ready();
    expect((await errorOf(orders.createPharmacyOrder(body(), 'short'))).code).toBe(
      'VALIDATION_FAILED',
    );
    const ghost = await errorOf(
      orders.createPharmacyOrder(body({ addressId: 'f'.repeat(24) }), newIdempotencyKey()),
    );
    expect(ghost.code).toBe('NOT_FOUND');
    await api.clearPharmacyCart();
    expect((await errorOf(orders.createPharmacyOrder(body(), newIdempotencyKey()))).code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('cash on delivery is placed at once with no payment to make (PH-101)', async () => {
    const { body, cart } = await ready();
    const res = await orders.createPharmacyOrder(
      body({ paymentMethod: 'cod' }),
      newIdempotencyKey(),
    );
    expect(res.payment).toBeNull();
    expect(res.order).toMatchObject({
      status: 'placed',
      payment: { method: 'cod', status: 'pending' },
      cod: { amountDuePaise: cart.bill.totalPaise, cashStatus: 'pending' },
    });
  });

  it('refuses cash on delivery for pickup, (PH-101)', async () => {
    const { cart } = await ready();
    const pickup = await errorOf(
      orders.createPharmacyOrder(
        {
          fulfilment: 'pickup',
          phone: '+919876543210',
          paymentMethod: 'cod',
          expectedTotalPaise: cart.bill.itemsPaise,
        },
        newIdempotencyKey(),
      ),
    );
    expect(pickup.code).toBe('VALIDATION_FAILED');
    expect(pickup.details.issues).toEqual([expect.objectContaining({ path: 'paymentMethod' })]);
  });

  it('PRICE_CHANGED carries the new total and charges nothing', async () => {
    const { body, para, cart } = await ready();
    mockPharmacyProduct(para.id)!.pricePaise = 3000;
    const err = await errorOf(orders.createPharmacyOrder(body(), newIdempotencyKey()));
    expect(err.code).toBe('PRICE_CHANGED');
    const problem = checkoutProblemOf(err);
    expect(problem.kind).toBe('price_changed');
    if (problem.kind === 'price_changed') {
      expect(problem.details.expectedTotalPaise).toBe(cart.bill.totalPaise);
      expect(problem.details.newTotalPaise).toBe(problem.details.bill.totalPaise);
      expect(problem.details.newTotalPaise).not.toBe(cart.bill.totalPaise);
    }
    const user = (await import('@/mocks/db')).sessionUser()!;
    expect(mockOrderCount(user.id)).toBe(0);
    expect((await api.getPharmacyCart()).itemCount).toBe(6);
  });

  it('OUT_OF_STOCK names the lines and how many are left', async () => {
    const { body, para } = await ready();
    mockPharmacyProduct(para.id)!.stockNow = 2;
    const problem = checkoutProblemOf(
      await errorOf(orders.createPharmacyOrder(body(), newIdempotencyKey())),
    );
    expect(problem.kind).toBe('out_of_stock');
    if (problem.kind === 'out_of_stock') {
      expect(problem.details.items).toEqual([
        expect.objectContaining({
          productId: para.id,
          name: 'Paracetamol 500 mg',
          availableQty: 2,
        }),
      ]);
    }
  });

  it('NOT_SERVICEABLE for a PIN code the shop does not serve', async () => {
    await signIn();
    const far = await address('110001');
    const para = await product(SHOP_A, 'Paracetamol 500 mg');
    const cart = await api.addPharmacyCartItem({ productId: para.id, qty: 6 });
    const err = await errorOf(
      orders.createPharmacyOrder(
        {
          fulfilment: 'delivery',
          addressId: far.id,
          phone: '+919876543210',
          paymentMethod: 'online',
          expectedTotalPaise: cart.bill.totalPaise,
        },
        newIdempotencyKey(),
      ),
    );
    expect(checkoutProblemOf(err)).toEqual({
      kind: 'not_serviceable',
      details: { reason: 'pincode_not_served' },
    });
  });

  it('BELOW_MINIMUM and SHOP_CLOSED', async () => {
    const { body } = await ready(2);
    const below = checkoutProblemOf(
      await errorOf(orders.createPharmacyOrder(body(), newIdempotencyKey())),
    );
    expect(below.kind).toBe('below_minimum');
    await signIn();
    const g = await product(GUPTA, 'Paracetamol 500 mg');
    await api.clearPharmacyCart();
    const cart = await api.addPharmacyCartItem({ productId: g.id, qty: 3 });
    const closed = checkoutProblemOf(
      await errorOf(
        orders.createPharmacyOrder(
          body({ expectedTotalPaise: cart.bill.totalPaise }),
          newIdempotencyKey(),
        ),
      ),
    );
    expect(closed.kind).toBe('shop_closed');
  });

  it('the demo payment moves payment_pending to placed, once', async () => {
    const { body } = await ready();
    const { order } = await orders.createPharmacyOrder(body(), newIdempotencyKey());
    const paid = await orders.payPharmacyOrderDemo(order.id);
    expect(paid).toMatchObject({ status: 'placed', payment: { status: 'paid' } });
    expect((await errorOf(orders.payPharmacyOrderDemo(order.id))).code).toBe('CONFLICT');
    expect((await orders.getPharmacyOrder(order.id))?.status).toBe('placed');
    expect((await orders.listPharmacyOrders({})).items).toHaveLength(1);
  });

  it('retry reuses the open gateway order, makes a new one after a failed payment, and ends with the window', async () => {
    mockOrderConfig.provider = 'razorpay';
    const { body } = await ready();
    const first = await orders.createPharmacyOrder(body(), newIdempotencyKey());
    expect(first.payment).toMatchObject({ provider: 'razorpay', keyId: 'rzp_test_mock' });
    const again = await orders.retryPharmacyPayment(first.order.id);
    expect(again.payment!.orderId).toBe(first.payment!.orderId);
    const bad = await errorOf(
      orders.verifyPharmacyPayment(first.order.id, {
        razorpayOrderId: first.payment!.orderId,
        razorpayPaymentId: 'pay_1',
        razorpaySignature: 'wrong',
      }),
    );
    expect(bad.code).toBe('VALIDATION_FAILED');
    const fresh = await orders.retryPharmacyPayment(first.order.id);
    expect(fresh.payment!.orderId).not.toBe(first.payment!.orderId);
    const paid = await orders.verifyPharmacyPayment(first.order.id, {
      razorpayOrderId: fresh.payment!.orderId,
      razorpayPaymentId: 'pay_2',
      razorpaySignature: 'sig_ok',
    });
    expect(paid.status).toBe('placed');
    // A second order, left unpaid past the window, cannot be paid again.
    await api.addPharmacyCartItem({
      productId: (await product(SHOP_A, 'Paracetamol 500 mg')).id,
      qty: 6,
    });
    const cart = await api.getPharmacyCart();
    const second = await orders.createPharmacyOrder(
      body({ expectedTotalPaise: cart.bill.totalPaise }),
      newIdempotencyKey(),
    );
    mockAgeOrder(second.order.id, 20);
    expect((await errorOf(orders.retryPharmacyPayment(second.order.id))).code).toBe('CONFLICT');
  });

  it('answers like a missing route when the flag is off', async () => {
    flag.pharmacyEnabled = false;
    await signIn();
    const err = await errorOf(orders.createPharmacyOrder({} as never, newIdempotencyKey()));
    expect(isApiError(err, 'NOT_FOUND')).toBe(true);
  });
});
