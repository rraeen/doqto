import { ApiError } from '@doqto/api-client';
import {
  ENDPOINTS,
  PHARMACY_SHOP_RESPONSE_MINUTES,
  PHARMACY_PICKUP_CODE_ATTEMPTS,
  PHARMACY_PICKUP_WINDOW_HOURS,
  PharmacyReasonRequestSchema,
  PharmacyShopOrderPageSchema,
  PickedUpPharmacyOrderRequestSchema,
  PharmacyShopOrderSchema,
  canTransition,
  computePharmacyBill,
  nextPharmacyStatuses,
  type PharmacyOrderStatus,
  type PharmacyShopOrder,
  type PharmacyShopOrderPage,
  type PharmacyShopOrderRow,
} from '@doqto/shared';
import { apiRequest } from '../api';
import { targetStatus, type ShopAction } from './pharmacy-orders-logic';

export interface OrderListQuery {
  status?: PharmacyOrderStatus;
  q?: string;
  cursor?: string | null;
}

/** What the orders screens need from the server. Real and mock both implement it. */
export interface PharmacyOrdersClient {
  list(unitId: string, query: OrderListQuery): Promise<PharmacyShopOrderPage>;
  get(unitId: string, orderId: string): Promise<PharmacyShopOrder>;
  /** `reason` is required for `reject` and `cancel`; `code` (the pickup code) for `pickedUp`. */
  act(
    unitId: string,
    orderId: string,
    action: ShopAction,
    reason?: string,
    code?: string,
  ): Promise<PharmacyShopOrder>;
}

export const pharmacyOrdersKey = (unitId: string) =>
  ['console', 'pharmacy', 'orders', unitId] as const;

const routes = ENDPOINTS.consolePharmacy;
const PAGE_SIZE = 20;

const actionPath = {
  accept: routes.orderAccept,
  reject: routes.orderReject,
  pack: routes.orderPack,
  dispatch: routes.orderDispatch,
  cancel: routes.orderCancel,
  ready: routes.orderReady,
  pickedUp: routes.orderPickedUp,
} as const;

/** Talks to the real API (PH-46, PH-50). */
export const realPharmacyOrdersClient: PharmacyOrdersClient = {
  list: (unitId, query) => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.q?.trim()) params.set('q', query.q.trim());
    if (query.cursor) params.set('cursor', query.cursor);
    params.set('limit', String(PAGE_SIZE));
    return apiRequest(`${routes.orders(unitId)}?${params.toString()}`, {
      schema: PharmacyShopOrderPageSchema,
    });
  },
  get: (unitId, orderId) =>
    apiRequest(routes.order(unitId, orderId), { schema: PharmacyShopOrderSchema }),
  act: (unitId, orderId, action, reason, code) =>
    apiRequest(actionPath[action](unitId, orderId), {
      method: 'POST',
      body:
        action === 'reject' || action === 'cancel'
          ? PharmacyReasonRequestSchema.parse({ reason })
          : action === 'pickedUp'
            ? PickedUpPharmacyOrderRequestSchema.parse({ code })
            : {},
      schema: PharmacyShopOrderSchema,
    }),
};

// ---- Mock ------------------------------------------------------------------------------------

const oid = (n: number) => (n + 0x5000).toString(16).padStart(24, '0');
const MIN = 60_000;

interface Line {
  name: string;
  strength: string | null;
  packSize: string | null;
  qty: number;
  mrp: number;
  price: number;
  gst: 0 | 5 | 12 | 18;
}

const CATALOGUE: Line[] = [
  {
    name: 'Paracetamol 500 mg',
    strength: '500 mg',
    packSize: 'Strip of 15',
    qty: 1,
    mrp: 3000,
    price: 2800,
    gst: 12,
  },
  {
    name: 'Cough syrup',
    strength: null,
    packSize: 'Bottle of 100 ml',
    qty: 1,
    mrp: 12500,
    price: 11200,
    gst: 12,
  },
  {
    name: 'Vitamin C 500 mg',
    strength: '500 mg',
    packSize: 'Strip of 15',
    qty: 1,
    mrp: 2500,
    price: 2300,
    gst: 12,
  },
  {
    name: 'ORS powder',
    strength: null,
    packSize: 'Sachet of 21.8 g',
    qty: 1,
    mrp: 2200,
    price: 2100,
    gst: 5,
  },
  {
    name: 'Digital thermometer',
    strength: null,
    packSize: 'Single',
    qty: 1,
    mrp: 25000,
    price: 22500,
    gst: 12,
  },
];

const PATIENTS = [
  ['Anita Verma', '+919876500011'],
  ['Rahul Singh', '+919876500012'],
  ['Meera Joshi', '+919876500013'],
  ['Imran Khan', '+919876500014'],
  ['Kavita Rao', '+919876500015'],
] as const;

const SHOP = { deliveryFeePaise: 3000, freeDeliveryAbovePaise: 50000, minOrderPaise: 10000 };

function build(
  n: number,
  status: PharmacyOrderStatus,
  minutesAgo: number,
  now: Date,
  opts: {
    lines?: [number, number][];
    note?: string | null;
    reason?: string | null;
    fulfilment?: 'delivery' | 'pickup';
  } = {},
): PharmacyShopOrder {
  const pickup = opts.fulfilment === 'pickup';
  const [patientName, patientPhone] = PATIENTS[n % PATIENTS.length]!;
  const lines = (
    opts.lines ?? [
      [n % 5, 2],
      [(n + 2) % 5, 1],
    ]
  ).map(([i, qty]) => ({
    ...CATALOGUE[i]!,
    qty,
  }));
  const items = lines.map((l, i) => {
    const linePaise = l.price * l.qty;
    return {
      productId: oid(n * 10 + i),
      name: l.name,
      brand: null,
      strength: l.strength,
      packSize: l.packSize,
      image: null,
      qty: l.qty,
      mrpPaise: l.mrp,
      pricePaise: l.price,
      gstPercent: l.gst,
      linePaise,
      gstIncludedPaise: Math.round((linePaise * l.gst) / (100 + l.gst)),
    };
  });
  const bill = computePharmacyBill(
    items.map((i) => ({
      mrpPaise: i.mrpPaise,
      pricePaise: i.pricePaise,
      gstPercent: i.gstPercent,
      qty: i.qty,
      issue: null,
    })),
    pickup ? { ...SHOP, minOrderPaise: 0 } : SHOP,
    pickup ? 'pickup' : 'delivery',
  );
  const placedAt = new Date(now.getTime() - minutesAgo * MIN);
  // The history is the shortest path to the status that the table allows.
  const path: Partial<Record<PharmacyOrderStatus, PharmacyOrderStatus[]>> = {
    placed: ['placed'],
    accepted: ['placed', 'accepted'],
    packed: ['placed', 'accepted', 'packed'],
    dispatched: ['placed', 'accepted', 'packed', 'dispatched'],
    out_for_delivery: ['placed', 'accepted', 'packed', 'dispatched', 'out_for_delivery'],
    delivered: ['placed', 'accepted', 'packed', 'dispatched', 'out_for_delivery', 'delivered'],
    rejected: ['placed', 'rejected'],
    cancelled: ['placed', 'accepted', 'cancelled'],
    expired: ['placed', 'expired'],
    ready_for_pickup: ['placed', 'accepted', 'packed', 'ready_for_pickup'],
    picked_up: ['placed', 'accepted', 'packed', 'ready_for_pickup', 'picked_up'],
  };
  const steps = path[status] ?? ['placed'];
  const statusHistory = steps.map((s, i) => ({
    status: s,
    at: new Date(placedAt.getTime() + i * 4 * MIN).toISOString(),
    actor: (s === 'placed' || s === 'expired'
      ? 'system'
      : s === 'out_for_delivery' || s === 'delivered'
        ? 'doqto_delivery'
        : 'shop') as 'system' | 'shop' | 'doqto_delivery',
    note: s === status ? (opts.reason ?? null) : null,
  }));
  const refunded = status === 'rejected' || status === 'cancelled' || status === 'expired';
  const order: PharmacyShopOrder = {
    id: oid(n),
    number: `PH-20261127-${String(4800 + n)}`,
    status,
    fulfilment: pickup ? 'pickup' : 'delivery',
    items,
    bill,
    payment: {
      method: 'online',
      status: refunded ? 'refunded' : 'paid',
      paidAt: placedAt.toISOString(),
      refundedPaise: refunded ? bill.totalPaise : 0,
    },
    note: opts.note ?? null,
    reason: opts.reason ?? null,
    statusHistory,
    placedAt: placedAt.toISOString(),
    updatedAt: statusHistory[statusHistory.length - 1]!.at,
    patientName,
    patientPhone,
    address: pickup
      ? null
      : {
          name: patientName,
          phone: patientPhone,
          line1: `${10 + n}, Gandhi Nagar`,
          line2: 'Near the water tank',
          city: 'Lucknow',
          state: 'Uttar Pradesh',
          pincode: '226001',
          location: null,
        },
    respondBy:
      status === 'placed'
        ? new Date(placedAt.getTime() + PHARMACY_SHOP_RESPONSE_MINUTES * MIN).toISOString()
        : null,
    actions: [],
    settlementEligible: status === 'delivered' || status === 'picked_up',
    ...(status === 'ready_for_pickup'
      ? {
          pickupAttemptsLeft: PHARMACY_PICKUP_CODE_ATTEMPTS,
          pickupLocked: false,
        }
      : {}),
  };
  order.actions = shopMoves(order);
  return order;
}

/** The moves the shop is offered: the table, minus dispatch for pickup and ready for delivery. */
function shopMoves(o: Pick<PharmacyShopOrder, 'status' | 'fulfilment'>): PharmacyOrderStatus[] {
  return nextPharmacyStatuses(o.status, 'shop').filter(
    (to) =>
      !(to === 'dispatched' && o.fulfilment === 'pickup') &&
      !(to === 'ready_for_pickup' && o.fulfilment !== 'pickup'),
  );
}

/** The pickup code of every mock pickup order (the shop never receives it in the real API). */
export const MOCK_PICKUP_CODE = '482913';

export interface MockOrdersOptions {
  delayMs?: number;
  empty?: boolean;
  /** The clock the mock uses (tests move it). */
  now?: () => Date;
}

/**
 * An in-memory shop orders client in every status. It enforces the same status table as the
 * API (`canTransition`, actor `shop`), needs a reason to reject or cancel, expires a `placed`
 * order that nobody answered, and never carries the delivery OTP.
 */
export function createMockPharmacyOrdersClient(
  options: MockOrdersOptions = {},
): PharmacyOrdersClient & { add(status: PharmacyOrderStatus): PharmacyShopOrder } {
  const delay = options.delayMs ?? 250;
  const clock = options.now ?? (() => new Date());
  const t0 = clock();
  let counter = 40;
  const orders: PharmacyShopOrder[] = options.empty
    ? []
    : [
        build(1, 'placed', 2, t0, { note: 'Please ring the bell twice.' }),
        build(2, 'placed', 9, t0),
        build(3, 'placed', 13, t0, { lines: [[4, 1]] }),
        build(4, 'accepted', 40, t0),
        build(5, 'accepted', 55, t0, { note: 'Leave with the guard if I am out.' }),
        build(6, 'packed', 90, t0),
        build(7, 'dispatched', 130, t0),
        build(8, 'out_for_delivery', 180, t0),
        build(9, 'delivered', 24 * 60 + 30, t0),
        build(10, 'delivered', 3 * 24 * 60, t0),
        build(11, 'rejected', 5 * 60, t0, { reason: 'Out of stock for the cough syrup' }),
        build(12, 'cancelled', 26 * 60, t0, { reason: 'The patient asked to cancel' }),
        build(13, 'expired', 28 * 60, t0),
        build(14, 'accepted', 35, t0, { fulfilment: 'pickup' }),
        build(15, 'packed', 70, t0, { fulfilment: 'pickup' }),
        build(16, 'ready_for_pickup', 100, t0, { fulfilment: 'pickup' }),
        build(17, 'picked_up', 26 * 60, t0, { fulfilment: 'pickup' }),
      ];
  const tries = new Map<string, number>();

  const wait = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const find = (id: string) => {
    const o = orders.find((x) => x.id === id);
    if (!o) throw new ApiError(404, 'NOT_FOUND', 'Order not found', {});
    return o;
  };
  /** A placed order the shop did not answer in time is expired by the system. */
  function expireOverdue() {
    const now = clock().getTime();
    for (const o of orders) {
      if (o.status === 'placed' && o.respondBy && Date.parse(o.respondBy) <= now) {
        move(o, 'expired', 'system', null);
      }
    }
  }
  function move(
    o: PharmacyShopOrder,
    to: PharmacyOrderStatus,
    actor: 'shop' | 'system',
    reason: string | null,
  ) {
    const at = clock().toISOString();
    o.status = to;
    o.updatedAt = at;
    o.statusHistory = [...o.statusHistory, { status: to, at, actor, note: reason }];
    o.respondBy = null;
    o.actions = shopMoves(o);
    if (reason) o.reason = reason;
    if (to === 'ready_for_pickup') {
      o.pickupAttemptsLeft = PHARMACY_PICKUP_CODE_ATTEMPTS;
      o.pickupLocked = false;
      o.pickupBy = new Date(
        clock().getTime() + PHARMACY_PICKUP_WINDOW_HOURS * 3_600_000,
      ).toISOString();
    } else {
      delete o.pickupAttemptsLeft;
      delete o.pickupLocked;
      delete o.pickupBy;
    }
    if (to === 'rejected' || to === 'cancelled' || to === 'expired') {
      o.payment = { ...o.payment, status: 'refund_pending', refundedPaise: 0 };
    }
    o.settlementEligible = to === 'delivered' || to === 'picked_up';
  }
  /** A ready pickup order nobody collected in time is cancelled by the system and refunded. */
  function expirePickups() {
    const now = clock().getTime();
    for (const o of orders) {
      if (o.status === 'ready_for_pickup' && o.pickupBy && Date.parse(o.pickupBy) <= now) {
        move(o, 'cancelled', 'system', 'Not collected in time');
      }
    }
  }
  const row = (o: PharmacyShopOrder): PharmacyShopOrderRow => ({
    id: o.id,
    number: o.number,
    status: o.status,
    fulfilment: o.fulfilment,
    patientName: o.patientName,
    itemCount: o.items.reduce((n, i) => n + i.qty, 0),
    totalPaise: o.bill.totalPaise,
    placedAt: o.placedAt,
    respondBy: o.respondBy,
  });

  return {
    async list(_unitId, query) {
      await wait();
      expireOverdue();
      expirePickups();
      const q = query.q?.trim().toLowerCase();
      const rows = orders
        .filter((o) => !query.status || o.status === query.status)
        .filter((o) => !q || o.number.toLowerCase().includes(q) || o.patientPhone.includes(q))
        .sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
      const offset = query.cursor ? Number(query.cursor) : 0;
      const items = rows.slice(offset, offset + PAGE_SIZE).map(row);
      return {
        items,
        nextCursor: offset + items.length < rows.length ? String(offset + items.length) : null,
        total: rows.length,
      };
    },
    async get(_unitId, orderId) {
      await wait();
      expireOverdue();
      expirePickups();
      return structuredClone(find(orderId));
    },
    async act(_unitId, orderId, action, reason, code) {
      await wait();
      expireOverdue();
      expirePickups();
      const o = find(orderId);
      const to = targetStatus(action);
      if (action === 'reject' || action === 'cancel') {
        const parsed = PharmacyReasonRequestSchema.safeParse({ reason });
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
            issues: [{ path: 'reason', message: 'Tell the patient why (3 to 200 characters)' }],
          });
        }
        reason = parsed.data.reason;
      }
      if (
        !canTransition(o.status, to, 'shop') ||
        (action === 'cancel' && o.status !== 'accepted' && o.status !== 'ready_for_pickup') ||
        (action === 'dispatch' && o.fulfilment === 'pickup') ||
        ((action === 'ready' || action === 'pickedUp') && o.fulfilment !== 'pickup')
      ) {
        throw new ApiError(409, 'CONFLICT', 'This order cannot move to that status now', {
          status: o.status,
        });
      }
      if (action === 'pickedUp') {
        const parsed = PickedUpPharmacyOrderRequestSchema.safeParse({ code });
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
            issues: [{ path: 'code', message: 'Expected the 6-digit pickup code' }],
          });
        }
        const used = tries.get(o.id) ?? 0;
        if (used >= PHARMACY_PICKUP_CODE_ATTEMPTS) {
          throw new ApiError(400, 'OTP_LOCKED', 'Too many wrong pickup codes', {
            attemptsLeft: 0,
          });
        }
        if (parsed.data.code !== MOCK_PICKUP_CODE) {
          tries.set(o.id, used + 1);
          const left = PHARMACY_PICKUP_CODE_ATTEMPTS - used - 1;
          o.pickupAttemptsLeft = left;
          o.pickupLocked = left === 0;
          throw new ApiError(
            400,
            left === 0 ? 'OTP_LOCKED' : 'OTP_INVALID',
            'That pickup code is not right',
            { attemptsLeft: left },
          );
        }
      }
      move(o, to, 'shop', action === 'reject' || action === 'cancel' ? (reason ?? null) : null);
      return structuredClone(o);
    },
    add(status) {
      const o = build(++counter, status, 0, clock());
      orders.unshift(o);
      return structuredClone(o);
    },
  };
}

let mockClient: ReturnType<typeof createMockPharmacyOrdersClient> | undefined;

/**
 * The orders client. Mock until the orders API (PH-43, PH-46, PH-50) is merged: set
 * `NEXT_PUBLIC_PHARMACY_ORDERS_API=real` to switch.
 */
export function getPharmacyOrdersClient(): PharmacyOrdersClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_ORDERS_API === 'real') return realPharmacyOrdersClient;
  mockClient ??= createMockPharmacyOrdersClient();
  return mockClient;
}
