import { ApiError } from '@doqto/api-client';
import {
  DeliverPharmacyOrderRequestSchema,
  ENDPOINTS,
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  type PharmacyReceiverRelation,
  PharmacyAdminOrderPageSchema,
  PharmacyAdminOrderSchema,
  PharmacyReasonRequestSchema,
  canTransition,
  computePharmacyBill,
  nextPharmacyStatuses,
  type PharmacyAdminOrder,
  type PharmacyAdminOrderPage,
  type PharmacyAdminOrderRow,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { apiRequest } from '../api';

/**
 * A row as the queue shows it. `updatedAt` (when the status last changed) and `patientPhone` (to
 * call from the queue) are not in the contract's row yet: the mock sends them and the real API
 * does not, so the queue falls back to `placedAt` and shows no call link until the row has them.
 */
export type DeliveryRow = PharmacyAdminOrderRow & { updatedAt?: string; patientPhone?: string };

/** Optional record of who received the order (DL-01). */
export interface DeliveryHandover {
  receivedBy?: string;
  relation?: PharmacyReceiverRelation;
  note?: string;
}

export interface DeliveryListQuery {
  status?: PharmacyOrderStatus;
  q?: string;
  cursor?: string | null;
}

export interface DeliveryPage extends Omit<PharmacyAdminOrderPage, 'items'> {
  items: DeliveryRow[];
}

/** What the delivery screens need from the server. Real and mock both implement it. */
export interface PharmacyDeliveryClient {
  list(query: DeliveryListQuery): Promise<DeliveryPage>;
  get(orderId: string, reveal?: { phone?: boolean; address?: boolean }): Promise<PharmacyAdminOrder>;
  /** `dispatched` to `out_for_delivery`. */
  start(orderId: string): Promise<PharmacyAdminOrder>;
  /**
   * With the code the patient reads out. Never kept by the client. A cash on delivery order also
   * needs `cashCollectedPaise`, the exact amount due (PH-101).
   */
  deliver(
    orderId: string,
    otp: string,
    cashCollectedPaise?: number,
    handover?: DeliveryHandover,
  ): Promise<PharmacyAdminOrder>;
  cancel(orderId: string, reason: string): Promise<PharmacyAdminOrder>;
  unlock(orderId: string, reason: string): Promise<PharmacyAdminOrder>;
}

export const pharmacyDeliveryKey = ['admin', 'pharmacy-orders'] as const;

const paths = ENDPOINTS.platform;
const PAGE_SIZE = 20;

/** Talks to the real API (PH-50). */
export const realPharmacyDeliveryClient: PharmacyDeliveryClient = {
  list: (query) => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.q?.trim()) params.set('q', query.q.trim());
    if (query.cursor) params.set('cursor', query.cursor);
    params.set('limit', String(PAGE_SIZE));
    return apiRequest(`${paths.pharmacyOrders}?${params.toString()}`, {
      schema: PharmacyAdminOrderPageSchema,
    });
  },
  get: (id, reveal) => {
    const params = new URLSearchParams();
    if (reveal?.phone) params.append('reveal', 'phone');
    if (reveal?.address) params.append('reveal', 'address');
    const query = params.toString();
    return apiRequest(`${paths.pharmacyOrder(id)}${query ? `?${query}` : ''}`, {
      schema: PharmacyAdminOrderSchema,
    });
  },
  start: (id) =>
    apiRequest(paths.pharmacyOrderOutForDelivery(id), {
      method: 'POST',
      body: {},
      schema: PharmacyAdminOrderSchema,
    }),
  deliver: (id, otp, cashCollectedPaise, handover) =>
    apiRequest(paths.pharmacyOrderDeliver(id), {
      method: 'POST',
      body: DeliverPharmacyOrderRequestSchema.parse({
        otp,
        ...(handover ?? {}),
        ...(cashCollectedPaise === undefined ? {} : { cashCollectedPaise }),
      }),
      schema: PharmacyAdminOrderSchema,
    }),
  cancel: (id, reason) =>
    apiRequest(paths.pharmacyOrderCancel(id), {
      method: 'POST',
      body: PharmacyReasonRequestSchema.parse({ reason }),
      schema: PharmacyAdminOrderSchema,
    }),
  unlock: (id, reason) =>
    apiRequest(paths.pharmacyOrderUnlockOtp(id), {
      method: 'POST',
      body: PharmacyReasonRequestSchema.parse({ reason }),
      schema: PharmacyAdminOrderSchema,
    }),
};

// ---- Mock ------------------------------------------------------------------------------------

const oid = (n: number) => (n + 0x7000).toString(16).padStart(24, '0');
const MIN = 60_000;

export interface MockDeliveryOptions {
  delayMs?: number;
  empty?: boolean;
  now?: () => Date;
  /** The code every mock order expects. Real codes are the patient's; this is for the demo. */
  otp?: string;
}

interface Seed {
  status: PharmacyOrderStatus;
  /** Minutes since the order was placed. */
  age: number;
  shop: [name: string, pincode: string];
  paid?: boolean;
  wrong?: number;
  pickup?: boolean;
  /** Cash on delivery: the patient pays the delivery person at the door (PH-101). */
  cod?: boolean;
}

const SHOPS: [string, string][] = [
  ['Sharma Medical Store', '226001'],
  ['City Chemist', '226010'],
  ['Green Cross Pharmacy', '226016'],
];
const PATIENTS = [
  ['Anita Verma', '+919876500011'],
  ['Rahul Singh', '+919876500012'],
  ['Meera Joshi', '+919876500013'],
  ['Imran Khan', '+919876500014'],
  ['Kavita Rao', '+919876500015'],
] as const;

const SEEDS: Seed[] = [
  { status: 'payment_pending', age: 6, shop: SHOPS[0]!, paid: false },
  { status: 'placed', age: 9, shop: SHOPS[1]! },
  { status: 'accepted', age: 25, shop: SHOPS[0]! },
  { status: 'packed', age: 40, shop: SHOPS[2]! },
  { status: 'dispatched', age: 95, shop: SHOPS[0]! },
  { status: 'dispatched', age: 62, shop: SHOPS[1]! },
  { status: 'dispatched', age: 33, shop: SHOPS[2]! },
  { status: 'dispatched', age: 12, shop: SHOPS[0]! },
  { status: 'out_for_delivery', age: 120, shop: SHOPS[1]! },
  { status: 'out_for_delivery', age: 140, shop: SHOPS[2]!, wrong: PHARMACY_DELIVERY_OTP_ATTEMPTS },
  { status: 'delivered', age: 180, shop: SHOPS[0]! },
  { status: 'delivered', age: 3 * 24 * 60, shop: SHOPS[1]! },
  { status: 'cancelled', age: 5 * 60, shop: SHOPS[2]! },
  { status: 'out_for_delivery', age: 50, shop: SHOPS[0]!, paid: false, cod: true },
];

/**
 * An in-memory Doqto delivery side. It enforces the same status table as the API
 * (`canTransition`, actor `doqto_delivery`) and the same delivery-code rules: a wrong code counts,
 * the fifth wrong code locks the order (the sixth try is refused even if it is right), unlocking
 * needs an admin and a reason, and a code works once. It never returns the code.
 */
export function createMockPharmacyDeliveryClient(
  options: MockDeliveryOptions = {},
): PharmacyDeliveryClient & { orders: PharmacyAdminOrder[] } {
  const delay = options.delayMs ?? 250;
  const clock = options.now ?? (() => new Date());
  const code = options.otp ?? '123456';
  const t0 = clock();
  const wrongCount = new Map<string, number>();

  const build = (n: number, s: Seed): PharmacyAdminOrder => {
    const [patientName, patientPhone] = PATIENTS[n % PATIENTS.length]!;
    const qtyA = (n % 3) + 1;
    const items = [
      { name: 'Paracetamol 500 mg', price: 2800, qty: qtyA, gst: 12 },
      { name: 'Cough syrup', price: 11200, qty: 1, gst: 12 },
    ].map((l, i) => {
      const linePaise = l.price * l.qty;
      return {
        productId: oid(n * 10 + i),
        name: l.name,
        brand: null,
        strength: null,
        packSize: i === 0 ? 'Strip of 15' : 'Bottle of 100 ml',
        image: null,
        qty: l.qty,
        mrpPaise: l.price,
        pricePaise: l.price,
        gstPercent: 12 as const,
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
      { deliveryFeePaise: 3000, freeDeliveryAbovePaise: 50000, minOrderPaise: 10000 },
    );
    const placedAt = new Date(t0.getTime() - s.age * MIN);
    const path: Partial<Record<PharmacyOrderStatus, PharmacyOrderStatus[]>> = {
      payment_pending: [],
      placed: ['placed'],
      accepted: ['placed', 'accepted'],
      packed: ['placed', 'accepted', 'packed'],
      dispatched: ['placed', 'accepted', 'packed', 'dispatched'],
      out_for_delivery: ['placed', 'accepted', 'packed', 'dispatched', 'out_for_delivery'],
      delivered: ['placed', 'accepted', 'packed', 'dispatched', 'out_for_delivery', 'delivered'],
      cancelled: ['placed', 'accepted', 'cancelled'],
    };
    const steps = path[s.status] ?? [];
    const history = steps.map((st, i) => ({
      status: st,
      at: new Date(placedAt.getTime() + (i + 1) * 4 * MIN).toISOString(),
      actor: (st === 'placed'
        ? 'system'
        : st === 'out_for_delivery' || st === 'delivered'
          ? 'doqto_delivery'
          : 'shop') as 'system' | 'shop' | 'doqto_delivery',
      note: st === 'cancelled' ? 'The patient asked to cancel' : null,
    }));
    const id = oid(n);
    if (s.wrong) wrongCount.set(id, s.wrong);
    const paid = s.paid !== false;
    const o: PharmacyAdminOrder = {
      id,
      number: `PH-20261128-${String(5100 + n)}`,
      status: s.status,
      fulfilment: 'delivery',
      items,
      bill,
      cod: s.cod
        ? {
            amountDuePaise: bill.totalPaise,
            cashStatus: 'pending',
            cashCollectedPaise: 0,
            collectedAt: null,
            depositedAt: null,
          }
        : null,
      payment: {
        method: s.cod ? 'cod' : 'online',
        status: !paid ? 'pending' : s.status === 'cancelled' ? 'refunded' : 'paid',
        paidAt: paid ? placedAt.toISOString() : null,
        refundedPaise: s.status === 'cancelled' ? bill.totalPaise : 0,
      },
      note: n % 2 === 0 ? 'Please call before you arrive.' : null,
      reason: s.status === 'cancelled' ? 'The patient asked to cancel' : null,
      statusHistory: history,
      placedAt: placedAt.toISOString(),
      updatedAt: history.at(-1)?.at ?? placedAt.toISOString(),
      shop: {
        slug: s.shop[0].toLowerCase().replace(/\W+/g, '-'),
        name: s.shop[0],
        phone: '+919876543210',
        addressLine: `${20 + n}, Market Road, Pincode ${s.shop[1]}`,
        city: 'Lucknow',
      },
      patientName,
      patientPhone,
      address: {
        name: patientName,
        phone: patientPhone,
        line1: `${10 + n}, Gandhi Nagar`,
        line2: 'Near the water tank',
        city: 'Lucknow',
        state: 'Uttar Pradesh',
        pincode: '226001',
        location: null,
      },
      otpAttemptsLeft: null,
      actions: [],
      settlementEligible: s.status === 'delivered',
    };
    return refresh(o);
  };

  /** Recomputes what depends on the status and the wrong-code count. */
  function refresh(o: PharmacyAdminOrder): PharmacyAdminOrder {
    o.actions = nextPharmacyStatuses(o.status, 'doqto_delivery');
    o.otpAttemptsLeft =
      o.status === 'out_for_delivery'
        ? Math.max(0, PHARMACY_DELIVERY_OTP_ATTEMPTS - (wrongCount.get(o.id) ?? 0))
        : null;
    o.settlementEligible = o.status === 'delivered';
    return o;
  }

  const orders: PharmacyAdminOrder[] = options.empty ? [] : SEEDS.map((s, i) => build(i + 1, s));

  const wait = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const find = (id: string) => {
    const o = orders.find((x) => x.id === id);
    if (!o) throw new ApiError(404, 'NOT_FOUND', 'Order not found', {});
    return o;
  };
  const stale = () =>
    new ApiError(409, 'CONFLICT', 'This order changed. Refresh and try again.', {});
  function move(o: PharmacyAdminOrder, to: PharmacyOrderStatus, note: string | null) {
    if (!canTransition(o.status, to, 'doqto_delivery')) throw stale();
    const at = clock().toISOString();
    o.status = to;
    o.updatedAt = at;
    o.statusHistory = [...o.statusHistory, { status: to, at, actor: 'doqto_delivery', note }];
    if (note) o.reason = note;
    if (to === 'cancelled' && o.payment.status === 'paid') {
      o.payment = { ...o.payment, status: 'refund_pending' };
    }
    refresh(o);
  }
  const row = (o: PharmacyAdminOrder): DeliveryRow => ({
    id: o.id,
    number: o.number,
    status: o.status,
    patientName: o.patientName,
    itemCount: o.items.reduce((n, i) => n + i.qty, 0),
    totalPaise: o.bill.totalPaise,
    placedAt: o.placedAt,
    respondBy: null,
    shopName: o.shop.name,
    pincode: o.address?.pincode ?? null,
    updatedAt: o.updatedAt,
    patientPhone: o.patientPhone,
  });
  const reasonOrThrow = (reason: string) => {
    const parsed = PharmacyReasonRequestSchema.safeParse({ reason });
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'reason', message: 'Give a reason (3 to 200 characters)' }],
      });
    }
    return parsed.data.reason;
  };

  return {
    orders,
    async list(query) {
      await wait();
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
    async get(id) {
      await wait();
      return structuredClone(find(id));
    },
    async start(id) {
      await wait();
      const o = find(id);
      move(o, 'out_for_delivery', null);
      return structuredClone(o);
    },
    async deliver(id, otp, cashCollectedPaise, handover) {
      await wait();
      const parsed = DeliverPharmacyOrderRequestSchema.safeParse({ otp, ...(handover ?? {}) });
      if (!parsed.success) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
          issues: [{ path: 'otp', message: 'Expected the 6-digit delivery code' }],
        });
      }
      const o = find(id);
      if (o.status !== 'out_for_delivery') throw stale();
      const wrong = wrongCount.get(id) ?? 0;
      // After the allowed wrong codes even the right code is refused, until an admin unlocks.
      if (wrong >= PHARMACY_DELIVERY_OTP_ATTEMPTS) {
        throw new ApiError(400, 'OTP_LOCKED', 'The delivery code is locked', { attemptsLeft: 0 });
      }
      if (parsed.data.otp !== code) {
        wrongCount.set(id, wrong + 1);
        refresh(o);
        throw new ApiError(400, 'OTP_INVALID', 'Wrong code', {
          attemptsLeft: PHARMACY_DELIVERY_OTP_ATTEMPTS - wrong - 1,
        });
      }
      // Cash on delivery: the exact cash is recorded before the order is delivered (PH-101).
      if (o.cod && cashCollectedPaise !== o.cod.amountDuePaise) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Collect the exact amount', {
          issues: [{ path: 'cashCollectedPaise', message: 'The cash must equal the amount due' }],
        });
      }
      move(o, 'delivered', null);
      o.deliveredAt = clock().toISOString();
      o.deliveredByName = 'Dev';
      if (handover && Object.keys(handover).length > 0) o.deliveredTo = { ...handover };
      if (o.cod) {
        const at = clock().toISOString();
        o.cod = {
          ...o.cod,
          cashStatus: 'collected',
          cashCollectedPaise: o.cod.amountDuePaise,
          collectedAt: at,
        };
        o.payment = { ...o.payment, status: 'paid', paidAt: at };
      }
      return structuredClone(o);
    },
    async cancel(id, reason) {
      await wait();
      const note = reasonOrThrow(reason);
      const o = find(id);
      move(o, 'cancelled', note);
      return structuredClone(o);
    },
    async unlock(id, reason) {
      await wait();
      reasonOrThrow(reason);
      const o = find(id);
      if (
        o.status !== 'out_for_delivery' ||
        (wrongCount.get(id) ?? 0) < PHARMACY_DELIVERY_OTP_ATTEMPTS
      ) {
        throw stale();
      }
      wrongCount.set(id, 0);
      refresh(o);
      return structuredClone(o);
    },
  };
}

let mock: ReturnType<typeof createMockPharmacyDeliveryClient> | undefined;

/**
 * The delivery client. Mock until the real routes are in use: set
 * `NEXT_PUBLIC_PHARMACY_DELIVERY_API=real` (or `NEXT_PUBLIC_PHARMACY_ORDERS_API=real`, which
 * switches both order clients together) to talk to `/platform/pharmacy-orders`.
 */
export function getPharmacyDeliveryClient(): PharmacyDeliveryClient {
  const real =
    process.env.NEXT_PUBLIC_PHARMACY_DELIVERY_API === 'real' ||
    process.env.NEXT_PUBLIC_PHARMACY_ORDERS_API === 'real';
  if (real) return realPharmacyDeliveryClient;
  mock ??= createMockPharmacyDeliveryClient();
  return mock;
}
