import {
  CancelPharmacyOrderRequestSchema,
  CreatePharmacyOrderRequestSchema,
  CreatePharmacyOrderResponseSchema,
  ENDPOINTS,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_KEY_REGEX,
  PHARMACY_COD_MAX_PAISE,
  PHARMACY_PARTIAL_FILL_WINDOW_MINUTES,
  PHARMACY_PAYMENT_WINDOW_MINUTES,
  PHARMACY_PICKUP_CODE_ATTEMPTS,
  PHARMACY_PICKUP_WINDOW_HOURS,
  PHARMACY_PROBLEM_WINDOW_HOURS,
  PharmacyOrderListQuerySchema,
  PharmacyOrderPageSchema,
  PharmacyOrderSchema,
  ReportPharmacyProblemRequestSchema,
  VerifyPharmacyPaymentRequestSchema,
  computePharmacyBill,
  isActivePharmacyStatus,
  isPharmacyPaymentMethodEnabled,
  pharmacyGstIncludedPaise,
  type CreatePharmacyOrderResponse,
  type PharmacyOrder,
} from '@doqto/shared';
import { delay, http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import * as db from './db';
import { mockAddressOf } from './handlers-addresses';
import {
  mockClearCart,
  mockPharmacyProduct,
  mockReadCart,
  mockShopSeed,
} from './handlers-pharmacy';
import { apiError, ok, parseBody, unauthenticated, url } from './respond';

/**
 * Mock pharmacy orders (PH-48): checkout with the same rules as the API. The server's total is the
 * only total (the request's `expectedTotalPaise` is only compared); the same `Idempotency-Key` and
 * body gives the same answer and one order; `cod` is refused; stock is taken at order creation;
 * the demo payment moves `payment_pending` to `placed`. Kept in localStorage. Answers 404 when the
 * pharmacy flag is off.
 */

const KEY = 'doqto_mock_pharmacy_orders';

interface StoredOrder {
  userId: string;
  order: PharmacyOrder;
  gatewayOrderId: string;
  /** The gateway order was marked failed (the next retry makes a new one). */
  paymentFailed: boolean;
}
interface Stored {
  orders: StoredOrder[];
  /** `userId:key` -> the request body it was first used with, and the answer. */
  keys: Record<string, { body: string; orderId: string }>;
  /** Patients who already got the browser-demo sample orders. */
  seeded?: string[];
}

function load(): Stored {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : { orders: [], keys: {} };
  } catch {
    return { orders: [], keys: {} };
  }
}

let store = load();
let counter = 1;

function save() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Storage blocked: orders still work until the page is reloaded.
  }
}

/** Knobs for tests and demos. */
export const mockOrderConfig = {
  /** `razorpay` makes the gateway order a Razorpay one (the screen opens Checkout). */
  provider: 'demo' as 'demo' | 'razorpay',
};

/** Empties every order. Tests call this between cases. */
export function resetOrderMock() {
  store = { orders: [], keys: {} };
  mockOrderConfig.provider = 'demo';
  save();
}

/** Makes an order's payment window look over, for a test. */
export function mockAgeOrder(orderId: string, minutes: number) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found) return;
  found.order = {
    ...found.order,
    placedAt: new Date(Date.parse(found.order.placedAt) - minutes * 60_000).toISOString(),
  };
  save();
}

/** How many orders the patient has, for tests. */
export const mockOrderCount = (userId: string) =>
  store.orders.filter((o) => o.userId === userId).length;

const off = () => apiError(404, 'NOT_FOUND', 'Not found');
const hex = (n: number) => n.toString(16).padStart(24, '0');

function requireUser() {
  const user = db.sessionUser();
  return user ? { user, error: undefined } : { user: undefined, error: unauthenticated() };
}

const nowIso = () => new Date().toISOString();

function paymentOrder(o: StoredOrder, amount: number) {
  return {
    provider: mockOrderConfig.provider,
    orderId: o.gatewayOrderId,
    amount,
    currency: 'INR' as const,
    keyId: mockOrderConfig.provider === 'razorpay' ? 'rzp_test_mock' : null,
  };
}

function response(o: StoredOrder): CreatePharmacyOrderResponse {
  // Cash on delivery has no gateway order (PH-101).
  if (o.order.payment.method === 'cod') return { order: o.order, payment: null };
  return { order: o.order, payment: paymentOrder(o, o.order.bill.totalPaise) };
}

function orderNumber(): string {
  const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, '');
  return `PH-${day}-${String(4800 + counter++).padStart(4, '0')}`;
}

const windowOver = (o: PharmacyOrder) =>
  Date.now() - Date.parse(o.placedAt) > PHARMACY_PAYMENT_WINDOW_MINUTES * 60_000;

const mine = (userId: string, id: string) =>
  store.orders.find((o) => o.userId === userId && o.order.id === id);

function setStatus(o: StoredOrder, status: PharmacyOrder['status'], actor: 'system' | 'patient') {
  const at = nowIso();
  o.order = {
    ...o.order,
    status,
    updatedAt: at,
    statusHistory: [...o.order.statusHistory, { status, at, actor, note: null }],
  };
}

export const handlersPharmacyOrders = [
  http.post(url(ENDPOINTS.myPharmacyOrders.list), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const key = request.headers.get(IDEMPOTENCY_KEY_HEADER) ?? '';
    if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
      return apiError(400, 'VALIDATION_FAILED', 'Validation failed', {
        issues: [{ path: IDEMPOTENCY_KEY_HEADER, message: 'Send a valid Idempotency-Key' }],
      });
    }
    const body = await parseBody(request, CreatePharmacyOrderRequestSchema);
    if (body.error) return body.error;
    await delay(250);

    // The same key and body is the same answer; the same key with another body is a conflict.
    const keyId = `${auth.user.id}:${key}`;
    const seen = store.keys[keyId];
    if (seen) {
      if (seen.body !== JSON.stringify(body.data)) {
        return apiError(409, 'CONFLICT', 'This key was already used for a different order');
      }
      const again = store.orders.find((o) => o.order.id === seen.orderId);
      if (again) return ok(CreatePharmacyOrderResponseSchema, response(again));
    }

    if (!isPharmacyPaymentMethodEnabled(body.data.paymentMethod)) {
      return apiError(400, 'VALIDATION_FAILED', 'Validation failed', {
        issues: [{ path: 'paymentMethod', message: 'Only online payment is available' }],
      });
    }
    const cart = mockReadCart(auth.user.id, body.data.fulfilment, body.data.addressId);
    if (!cart.shop || cart.lines.length === 0) {
      return apiError(400, 'VALIDATION_FAILED', 'Your cart is empty', {
        issues: [{ path: 'cart', message: 'Your cart is empty' }],
      });
    }
    const shop = mockShopSeed(cart.shop.slug)!;
    const address = body.data.addressId
      ? mockAddressOf(auth.user.id, body.data.addressId)
      : undefined;
    if (body.data.fulfilment === 'delivery' && !address) {
      return apiError(404, 'NOT_FOUND', 'Address not found');
    }

    if (!shop.open) return apiError(409, 'SHOP_CLOSED', 'This shop is closed right now');
    if (body.data.fulfilment === 'pickup' && !shop.pickupEnabled) {
      return apiError(409, 'NOT_SERVICEABLE', 'This shop does not offer pickup', {
        reason: 'pickup_off',
      });
    }
    if (body.data.fulfilment === 'delivery') {
      if (!shop.deliveryEnabled) {
        return apiError(409, 'NOT_SERVICEABLE', 'This shop does not deliver', {
          reason: 'delivery_off',
        });
      }
      if (!shop.servedPincodes.includes(address!.pincode)) {
        return apiError(409, 'NOT_SERVICEABLE', 'This shop does not deliver to this PIN code', {
          reason: 'pincode_not_served',
        });
      }
      // PH-100: beyond the farthest slab.
      if (cart.delivery && !cart.delivery.deliverable) {
        return apiError(409, 'NOT_SERVICEABLE', 'We do not deliver this far', {
          reason: 'outside_radius',
        });
      }
    }
    const unsellable = cart.lines.filter(
      (l) => l.issue === 'unavailable' || l.issue === 'prescription_required',
    );
    if (unsellable.length > 0) {
      return apiError(400, 'VALIDATION_FAILED', 'Some items cannot be sold', {
        issues: [{ path: 'cart', message: 'Remove the items that cannot be sold' }],
      });
    }
    const short = cart.lines.filter(
      (l) => l.issue === 'out_of_stock' || l.issue === 'not_enough_stock',
    );
    if (short.length > 0) {
      return apiError(409, 'OUT_OF_STOCK', 'Some items are out of stock', {
        items: short.map((l) => ({
          productId: l.productId,
          name: l.name,
          availableQty: l.availableQty,
        })),
      });
    }
    if (cart.bill.amountToMinimumPaise > 0) {
      return apiError(409, 'BELOW_MINIMUM', 'Your order is below the shop minimum', {
        minOrderPaise: cart.bill.minOrderPaise,
        amountToMinimumPaise: cart.bill.amountToMinimumPaise,
      });
    }
    const isCod = body.data.paymentMethod === 'cod';
    if (isCod) {
      const why =
        body.data.fulfilment !== 'delivery'
          ? 'Cash on delivery is only for delivery orders'
          : !shop.codEnabled
            ? 'This pharmacy does not take cash on delivery'
            : cart.bill.totalPaise > PHARMACY_COD_MAX_PAISE
              ? `Cash on delivery is available up to Rs ${PHARMACY_COD_MAX_PAISE / 100}. Pay online for this order`
              : null;
      if (why) {
        return apiError(400, 'VALIDATION_FAILED', why, {
          issues: [{ path: 'paymentMethod', message: why }],
        });
      }
    }
    if (cart.bill.totalPaise !== body.data.expectedTotalPaise) {
      return apiError(409, 'PRICE_CHANGED', 'The total has changed', {
        expectedTotalPaise: body.data.expectedTotalPaise,
        newTotalPaise: cart.bill.totalPaise,
        bill: cart.bill,
      });
    }

    // Stock is taken now and the cart is spent.
    for (const l of cart.lines) {
      const p = mockPharmacyProduct(l.productId);
      if (p) p.stockNow -= l.qty;
    }
    mockClearCart(auth.user.id);

    const at = nowIso();
    const id = hex(0x9000 + counter);
    const order: PharmacyOrder = {
      id,
      number: orderNumber(),
      // Cash on delivery is placed at once: nothing to pay online (PH-101).
      status: isCod ? 'placed' : 'payment_pending',
      fulfilment: body.data.fulfilment,
      items: cart.lines.map((l) => ({
        productId: l.productId,
        name: l.name,
        brand: null,
        strength: l.strength,
        packSize: l.packSize,
        image: null,
        qty: l.qty,
        mrpPaise: l.mrpPaise,
        pricePaise: l.pricePaise,
        gstPercent: l.gstPercent,
        linePaise: l.linePaise,
        gstIncludedPaise: l.gstIncludedPaise,
      })),
      bill: cart.bill,
      payment: {
        method: isCod ? 'cod' : 'online',
        status: 'pending',
        paidAt: null,
        refundedPaise: 0,
      },
      cod: isCod
        ? {
            amountDuePaise: cart.bill.totalPaise,
            cashStatus: 'pending',
            cashCollectedPaise: 0,
            collectedAt: null,
            depositedAt: null,
          }
        : null,
      note: body.data.note ?? null,
      reason: null,
      statusHistory: isCod
        ? [
            { status: 'payment_pending', at, actor: 'patient', note: null },
            { status: 'placed', at, actor: 'patient', note: null },
          ]
        : [{ status: 'payment_pending', at, actor: 'patient', note: null }],
      placedAt: at,
      updatedAt: at,
      shop: {
        slug: shop.slug,
        name: shop.name,
        phone: shop.phone,
        addressLine: `${shop.area}, Bareilly`,
        city: 'Bareilly',
      },
      address: address
        ? {
            name: address.name,
            phone: address.phone,
            line1: address.line1,
            line2: address.line2,
            city: address.city,
            state: address.state,
            pincode: address.pincode,
            location: address.location,
          }
        : null,
      phone: body.data.phone,
      deliveryOtp: null,
      pickupCode: null,
      canCancel: true,
    };
    const stored: StoredOrder = {
      userId: auth.user.id,
      order,
      gatewayOrderId: `order_mock_${id.slice(-8)}`,
      paymentFailed: false,
    };
    store.orders.push(stored);
    store.keys[keyId] = { body: JSON.stringify(body.data), orderId: id };
    save();
    return ok(CreatePharmacyOrderResponseSchema, response(stored), 201);
  }),

  http.get(url(ENDPOINTS.myPharmacyOrders.list), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const q = PharmacyOrderListQuerySchema.safeParse(params);
    if (!q.success) return apiError(400, 'VALIDATION_FAILED', 'Validation failed');
    await delay(150);
    ensureSamples(auth.user.id);
    const all = store.orders
      .filter((o) => o.userId === auth.user.id)
      .map((o) => o.order)
      .filter((o) =>
        q.data.filter === 'all'
          ? true
          : q.data.filter === 'active'
            ? isActivePharmacyStatus(o.status)
            : !isActivePharmacyStatus(o.status),
      )
      // Open orders first, then the newest.
      .sort(
        (a, b) =>
          Number(isActivePharmacyStatus(b.status)) - Number(isActivePharmacyStatus(a.status)) ||
          Date.parse(b.placedAt) - Date.parse(a.placedAt),
      );
    const start = q.data.cursor ? Number(q.data.cursor) || 0 : 0;
    const slice = all.slice(start, start + q.data.limit);
    const end = start + slice.length;
    return ok(PharmacyOrderPageSchema, {
      items: slice.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        shopName: o.shop.name,
        itemCount: o.items.reduce((n, i) => n + i.qty, 0),
        totalPaise: o.bill.totalPaise,
        placedAt: o.placedAt,
      })),
      nextCursor: end < all.length ? String(end) : null,
    });
  }),

  http.get(url(ENDPOINTS.myPharmacyOrders.one(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(120);
    ensureSamples(auth.user.id);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.payDemo(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(250);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    if (found.order.status !== 'payment_pending') {
      return apiError(409, 'CONFLICT', 'This order is not waiting for payment');
    }
    found.order = {
      ...found.order,
      payment: { ...found.order.payment, status: 'paid', paidAt: nowIso() },
    };
    setStatus(found, 'placed', 'system');
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.payVerify(':id')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, VerifyPharmacyPaymentRequestSchema);
    if (body.error) return body.error;
    await delay(250);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    if (found.order.status !== 'payment_pending') {
      return apiError(409, 'CONFLICT', 'This order is not waiting for payment');
    }
    if (
      body.data.razorpaySignature !== 'sig_ok' ||
      body.data.razorpayOrderId !== found.gatewayOrderId
    ) {
      found.paymentFailed = true;
      save();
      return apiError(400, 'VALIDATION_FAILED', 'The payment could not be verified', {
        issues: [{ path: 'razorpaySignature', message: 'Bad signature' }],
      });
    }
    found.order = {
      ...found.order,
      payment: { ...found.order.payment, status: 'paid', paidAt: nowIso() },
    };
    setStatus(found, 'placed', 'system');
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.payRetry(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(200);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    if (found.order.status !== 'payment_pending' || windowOver(found.order)) {
      return apiError(409, 'CONFLICT', 'This order can no longer be paid');
    }
    // The open gateway order is reused; a new one is made after a failed payment.
    if (found.paymentFailed) {
      found.gatewayOrderId = `order_mock_${(Date.now() % 1e8).toString(16)}`;
      found.paymentFailed = false;
    }
    save();
    return ok(CreatePharmacyOrderResponseSchema, response(found));
  }),
  // ---- PH-49 / PH-53: patient routes after the order is placed ----

  http.post(url(ENDPOINTS.myPharmacyOrders.cancel(':id')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, CancelPharmacyOrderRequestSchema);
    if (body.error) return body.error;
    await delay(200);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    if (!cancellable(found.order.status)) {
      return apiError(409, 'CONFLICT', 'This order can no longer be cancelled');
    }
    cancelAndRefund(found, 'patient', body.data.reason ?? null);
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.reportProblem(':id')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, ReportPharmacyProblemRequestSchema);
    if (body.error) return body.error;
    await delay(200);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    const delivered = found.order.statusHistory.find((s) => s.status === 'delivered');
    if (found.order.status !== 'delivered' || !delivered) {
      return apiError(409, 'CONFLICT', 'Only a delivered order can have a problem reported');
    }
    if (Date.now() - Date.parse(delivered.at) > PHARMACY_PROBLEM_WINDOW_HOURS * 3_600_000) {
      return apiError(409, 'CONFLICT', 'The time to report a problem has passed');
    }
    if (found.order.dispute?.status === 'open' && found.order.dispute.kind === body.data.kind) {
      return apiError(409, 'CONFLICT', 'This problem is already reported');
    }
    found.order = {
      ...found.order,
      dispute: {
        id: hex(0xd000 + counter++),
        kind: body.data.kind,
        status: 'open',
        openedAt: nowIso(),
      },
      updatedAt: nowIso(),
    };
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.partialFillAccept(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(200);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    const fill = found.order.partialFill;
    if (!fill || fill.status !== 'awaiting_patient') {
      return apiError(409, 'CONFLICT', 'Nothing is waiting for your answer');
    }
    const shop = mockShopSeed(found.order.shop.slug)!;
    const kept = found.order.items.filter((i) => !i.unavailable);
    const bill = computePharmacyBill(
      kept.map((i) => ({
        mrpPaise: i.mrpPaise,
        pricePaise: i.pricePaise,
        gstPercent: i.gstPercent,
        qty: i.qty,
        issue: null,
      })),
      {
        deliveryFeePaise: found.order.bill.deliveryFeePaise,
        freeDeliveryAbovePaise: shop.freeDeliveryAbovePaise,
        minOrderPaise: 0,
      },
      'delivery',
    );
    // The delivery fee never goes up; the shop's minimum is not checked again.
    const newBill = {
      ...bill,
      deliveryFeePaise: Math.min(bill.deliveryFeePaise, found.order.bill.deliveryFeePaise),
    };
    newBill.totalPaise = newBill.itemsPaise + newBill.deliveryFeePaise;
    const refund = Math.max(0, found.order.bill.totalPaise - newBill.totalPaise);
    for (const line of fill.lines) {
      const p = mockPharmacyProduct(line.productId);
      if (p) p.stockNow += line.qty;
    }
    found.order = {
      ...found.order,
      bill: newBill,
      payment: {
        ...found.order.payment,
        status: found.order.payment.status,
        refundedPaise: found.order.payment.refundedPaise + refund,
      },
      partialFill: {
        ...fill,
        status: 'accepted',
        decidedAt: nowIso(),
        respondBy: null,
        refundPaise: refund,
        newTotalPaise: newBill.totalPaise,
      },
      updatedAt: nowIso(),
    };
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.post(url(ENDPOINTS.myPharmacyOrders.partialFillDecline(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(200);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    const fill = found.order.partialFill;
    if (!fill || fill.status !== 'awaiting_patient') {
      return apiError(409, 'CONFLICT', 'Nothing is waiting for your answer');
    }
    cancelAndRefund(found, 'patient', 'Declined the order without the unavailable items');
    found.order = {
      ...found.order,
      partialFill: { ...fill, status: 'declined', decidedAt: nowIso(), respondBy: null },
    };
    save();
    return ok(PharmacyOrderSchema, found.order);
  }),

  http.get(url(ENDPOINTS.myPharmacyOrders.invoice(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(150);
    const found = mine(auth.user.id, String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Order not found');
    if (found.order.status !== 'delivered') {
      return apiError(409, 'CONFLICT', 'The invoice is ready once the order is delivered');
    }
    // A tiny valid PDF, so a download button has something to save in the mock.
    const pdf =
      '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    return new HttpResponse(pdf, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${found.order.number}.pdf"`,
      },
    });
  }),
];

// ---- Helpers for the routes above, tests and the browser demo ---------------------------------

/** Before the shop packs it, the patient may still cancel. */
const cancellable = (status: PharmacyOrder['status']) =>
  status === 'payment_pending' || status === 'placed' || status === 'accepted';

/** Cancels the order, gives the stock back, and refunds what was paid. */
function cancelAndRefund(o: StoredOrder, actor: 'patient' | 'system', reason: string | null) {
  const at = nowIso();
  for (const i of o.order.items) {
    const p = mockPharmacyProduct(i.productId);
    if (p && !i.unavailable) p.stockNow += i.qty;
  }
  const wasPaid = o.order.payment.status === 'paid';
  const total = o.order.bill.totalPaise;
  o.order = {
    ...o.order,
    status: 'cancelled',
    reason,
    pickupCode: null,
    pickupBy: null,
    canCancel: false,
    updatedAt: at,
    payment: wasPaid
      ? { ...o.order.payment, status: 'refunded', refundedPaise: total }
      : o.order.payment,
    statusHistory: [...o.order.statusHistory, { status: 'cancelled', at, actor, note: reason }],
  };
}

/** Moves an order to a status as the shop or Doqto would, for tests and the demo. */
export function mockSetOrderStatus(orderId: string, status: PharmacyOrder['status']) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found) return;
  const at = nowIso();
  found.order = {
    ...found.order,
    status,
    updatedAt: at,
    canCancel: cancellable(status),
    deliveryOtp: status === 'out_for_delivery' ? '482913' : null,
    // Delivered cash on delivery: the staff member took the exact cash (PH-101).
    ...(status === 'delivered' && found.order.cod
      ? {
          payment: { ...found.order.payment, status: 'paid' as const, paidAt: at },
          cod: {
            ...found.order.cod,
            cashStatus: 'collected' as const,
            cashCollectedPaise: found.order.cod.amountDuePaise,
            collectedAt: at,
          },
        }
      : {}),
    // Pickup (PH-102): the code shows only while the order is ready for pickup.
    pickupCode: status === 'ready_for_pickup' ? MOCK_PICKUP_CODE : null,
    pickupBy:
      status === 'ready_for_pickup'
        ? new Date(Date.parse(at) + PHARMACY_PICKUP_WINDOW_HOURS * 3_600_000).toISOString()
        : null,
    statusHistory: [
      ...found.order.statusHistory,
      {
        status,
        at,
        actor: status === 'out_for_delivery' || status === 'delivered' ? 'doqto_delivery' : 'shop',
        note: null,
      },
    ],
  };
  save();
}

/** The pickup code every mock pickup order has. */
export const MOCK_PICKUP_CODE = '482913';
const pickupTries = new Map<string, number>();

/**
 * The shop enters the code the patient showed: `picked_up` on the right code, else the tries left
 * (the fifth wrong one locks the order, as the server does).
 */
export function mockPickedUp(
  orderId: string,
  code: string,
): { ok: true } | { ok: false; locked: boolean; attemptsLeft: number } {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found || found.order.status !== 'ready_for_pickup') {
    return { ok: false, locked: false, attemptsLeft: 0 };
  }
  const used = pickupTries.get(orderId) ?? 0;
  if (used >= PHARMACY_PICKUP_CODE_ATTEMPTS) return { ok: false, locked: true, attemptsLeft: 0 };
  if (code !== MOCK_PICKUP_CODE) {
    pickupTries.set(orderId, used + 1);
    const left = PHARMACY_PICKUP_CODE_ATTEMPTS - used - 1;
    return { ok: false, locked: left === 0, attemptsLeft: left };
  }
  mockSetOrderStatus(orderId, 'picked_up');
  return { ok: true };
}

/** The pickup window ran out: cancelled by the system, restocked, refunded in full. */
export function mockExpirePickup(orderId: string) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found || found.order.status !== 'ready_for_pickup') return;
  cancelAndRefund(found, 'system', 'Not collected in time');
  save();
}

/** The shop marks a line unavailable: the order waits for the patient. */
export function mockStartPartialFill(orderId: string, productId: string) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found) return;
  const item = found.order.items.find((i) => i.productId === productId);
  if (!item) return;
  const at = nowIso();
  found.order = {
    ...found.order,
    items: found.order.items.map((i) =>
      i.productId === productId ? { ...i, unavailable: true } : i,
    ),
    partialFill: {
      changeId: `chg_${counter++}`,
      status: 'awaiting_patient',
      reason: null,
      lines: [{ productId, name: item.name, qty: item.qty, linePaise: item.linePaise }],
      requestedAt: at,
      respondBy: new Date(Date.now() + PHARMACY_PARTIAL_FILL_WINDOW_MINUTES * 60_000).toISOString(),
      decidedAt: null,
      refundPaise: 0,
      newTotalPaise: null,
    },
    updatedAt: at,
  };
  save();
}

/** Moves an order's history back in time (hours), for the report-problem window. */
export function mockAgeHistory(orderId: string, hours: number) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found) return;
  const shift = (iso: string) => new Date(Date.parse(iso) - hours * 3_600_000).toISOString();
  found.order = {
    ...found.order,
    placedAt: shift(found.order.placedAt),
    statusHistory: found.order.statusHistory.map((s) => ({ ...s, at: shift(s.at) })),
  };
  save();
}

/**
 * Example orders for the browser demo (only when mocks run in the app, never in tests): one
 * waiting for the pharmacy, one with unavailable items, one on its way, one delivered, one cancelled.
 */
function ensureSamples(userId: string) {
  if (!env.apiMocks) return;
  store.seeded ??= [];
  if (store.seeded.includes(userId) || store.orders.some((o) => o.userId === userId)) return;
  store.seeded.push(userId);
  const shop = mockShopSeed('sharma-medical-store')!;
  const para = mockPharmacyProduct(hex(0x1001));
  const syrup = mockPharmacyProduct(hex(0x1004));
  if (!para || !syrup) return;
  const lines = [
    { p: para, qty: 2 },
    { p: syrup, qty: 1 },
  ];
  const make = (
    n: number,
    status: PharmacyOrder['status'],
    hoursAgo: number,
    extra: Partial<PharmacyOrder> = {},
  ): StoredOrder => {
    const placed = new Date(Date.now() - hoursAgo * 3_600_000);
    const items = lines.map(({ p, qty }) => ({
      productId: p.id,
      name: p.name,
      brand: p.brand,
      strength: p.strength,
      packSize: p.packSize,
      image: null,
      qty,
      mrpPaise: p.mrp,
      pricePaise: p.pricePaise,
      gstPercent: 12 as const,
      linePaise: p.pricePaise * qty,
      gstIncludedPaise: pharmacyGstIncludedPaise(p.pricePaise * qty, 12),
    }));
    const bill = computePharmacyBill(
      items.map((i) => ({ ...i, issue: null })),
      shop,
      'delivery',
    );
    const paidStatuses: PharmacyOrder['status'][] = ['cancelled'];
    const at = placed.toISOString();
    const path: PharmacyOrder['status'][] = ['payment_pending', 'placed'];
    if (['accepted', 'packed', 'dispatched', 'out_for_delivery', 'delivered'].includes(status))
      path.push('accepted');
    if (['packed', 'dispatched', 'out_for_delivery', 'delivered'].includes(status))
      path.push('packed', 'dispatched');
    if (['out_for_delivery', 'delivered'].includes(status)) path.push('out_for_delivery');
    if (status === 'delivered') path.push('delivered');
    if (status === 'cancelled') path.push('cancelled');
    const order: PharmacyOrder = {
      id: hex(0xa000 + n),
      number: `PH-${at.slice(0, 10).replace(/-/g, '')}-${4900 + n}`,
      status,
      fulfilment: 'delivery',
      items,
      bill,
      payment: {
        method: 'online',
        status: paidStatuses.includes(status) ? 'refunded' : 'paid',
        paidAt: at,
        refundedPaise: paidStatuses.includes(status) ? bill.totalPaise : 0,
      },
      note: null,
      reason: status === 'cancelled' ? 'Changed my mind' : null,
      statusHistory: path.map((s, i) => ({
        status: s,
        at: new Date(placed.getTime() + i * 12 * 60_000).toISOString(),
        actor:
          s === 'payment_pending'
            ? 'patient'
            : s === 'placed'
              ? 'system'
              : s === 'cancelled'
                ? 'patient'
                : s === 'out_for_delivery' || s === 'delivered'
                  ? 'doqto_delivery'
                  : 'shop',
        note: s === 'cancelled' ? 'Changed my mind' : null,
      })),
      placedAt: at,
      updatedAt: at,
      shop: {
        slug: shop.slug,
        name: shop.name,
        phone: shop.phone,
        addressLine: `${shop.area}, Bareilly`,
        city: 'Bareilly',
      },
      address: {
        name: 'Asha Verma',
        phone: '+919876543210',
        line1: '12 MG Road',
        line2: null,
        city: 'Bareilly',
        state: 'Uttar Pradesh',
        pincode: '243001',
        location: null,
      },
      phone: '+919876543210',
      deliveryOtp: status === 'out_for_delivery' ? '482913' : null,
      pickupCode: null,
      canCancel: cancellable(status),
      ...extra,
    };
    return { userId, order, gatewayOrderId: `order_sample_${n}`, paymentFailed: false };
  };
  store.orders.push(
    make(1, 'placed', 0.2),
    make(2, 'accepted', 1),
    make(3, 'out_for_delivery', 3),
    make(4, 'delivered', 30),
    make(5, 'cancelled', 80),
  );
  // Order 2 is waiting for the patient's answer about an unavailable item.
  const second = store.orders.find((o) => o.order.id === hex(0xa002));
  if (second) {
    mockStartPartialFill(second.order.id, syrup.id);
  }
  save();
}

/** Adds `times` older delivered copies of an order, so a test can fill a list without placing each one. */
export function mockCloneOrder(orderId: string, times: number) {
  const found = store.orders.find((o) => o.order.id === orderId);
  if (!found) return;
  for (let i = 1; i <= times; i++) {
    const placed = new Date(Date.parse(found.order.placedAt) - i * 3_600_000).toISOString();
    store.orders.push({
      ...found,
      gatewayOrderId: `order_clone_${i}`,
      order: {
        ...found.order,
        id: hex(0xc000 + counter++),
        number: `PH-CLONE-${String(i).padStart(4, '0')}`,
        status: 'delivered',
        placedAt: placed,
        canCancel: false,
        statusHistory: found.order.statusHistory.map((s) => ({ ...s, at: placed })),
      },
    });
  }
  save();
}
