import {
  PHARMACY_SHOP_RESPONSE_MINUTES,
  canTransition,
  hasPermission,
  type MemberRole,
  type PharmacyOrderStatus,
  type PharmacyShopOrderRow,
} from '@doqto/shared';
import type { StatusTone } from '@doqto/ui/status-chip';

/**
 * What the shop can do to an order from its screens. `ready` and `pickedUp` are for pickup orders
 * (PH-102): `pickedUp` needs the patient's pickup code.
 */
export type ShopAction =
  'accept' | 'reject' | 'pack' | 'dispatch' | 'cancel' | 'ready' | 'pickedUp';

const TARGET: Record<ShopAction, PharmacyOrderStatus> = {
  accept: 'accepted',
  reject: 'rejected',
  pack: 'packed',
  dispatch: 'dispatched',
  cancel: 'cancelled',
  ready: 'ready_for_pickup',
  pickedUp: 'picked_up',
};

export const ACTIONS_WITH_REASON: readonly ShopAction[] = ['reject', 'cancel'];

export interface OrderRights {
  /** Accept, reject, pack and cancel (the `orders` permission). */
  orders: boolean;
  /** Mark dispatched (needs `dispatch` as well as `orders`: the API checks `orders`). */
  dispatch: boolean;
}

export function rightsOf(member: {
  role: MemberRole;
  permissions: readonly string[];
}): OrderRights {
  const orders = hasPermission(member, 'orders');
  return { orders, dispatch: orders && hasPermission(member, 'dispatch') };
}

/**
 * The buttons to show for an order in `status`. The status table decides what is possible
 * (`canTransition`, actor `shop`), and the role decides what this person may do. Cancel is only
 * offered from `accepted` and `ready_for_pickup`, as the API does. A pickup order is marked ready
 * and picked up; it is never dispatched (and a delivery order is never marked ready for pickup).
 */
export function availableActions(
  status: PharmacyOrderStatus,
  rights: OrderRights,
  serverActions?: readonly PharmacyOrderStatus[],
  fulfilment: 'delivery' | 'pickup' = 'delivery',
): ShopAction[] {
  const out: ShopAction[] = [];
  for (const action of Object.keys(TARGET) as ShopAction[]) {
    const to = TARGET[action];
    if (!canTransition(status, to, 'shop')) continue;
    if (action === 'cancel' && status !== 'accepted' && status !== 'ready_for_pickup') continue;
    if (action === 'dispatch' && fulfilment === 'pickup') continue;
    if ((action === 'ready' || action === 'pickedUp') && fulfilment !== 'pickup') continue;
    if (serverActions && !serverActions.includes(to)) continue;
    if (action === 'dispatch' ? !rights.dispatch : !rights.orders) continue;
    out.push(action);
  }
  return out;
}

export const targetStatus = (action: ShopAction): PharmacyOrderStatus => TARGET[action];

/** Statuses that need the shop to do something. */
export const needsShop = (status: PharmacyOrderStatus): boolean =>
  status === 'placed' ||
  status === 'accepted' ||
  status === 'packed' ||
  status === 'ready_for_pickup';

export const STATUS_TONE: Record<PharmacyOrderStatus, StatusTone> = {
  payment_pending: 'neutral',
  placed: 'warning',
  accepted: 'info',
  rejected: 'danger',
  packed: 'info',
  dispatched: 'info',
  out_for_delivery: 'info',
  delivered: 'success',
  cancelled: 'danger',
  expired: 'neutral',
  ready_for_pickup: 'info',
  picked_up: 'success',
};

/** The statuses a shop can filter by (no `payment_pending`: the shop never sees an unpaid order). */
export const SHOP_FILTER_STATUSES: readonly PharmacyOrderStatus[] = [
  'placed',
  'accepted',
  'packed',
  'dispatched',
  'out_for_delivery',
  'delivered',
  'ready_for_pickup',
  'picked_up',
  'rejected',
  'cancelled',
  'expired',
];

// ---- Time left to respond -----------------------------------------------------------------

export const msLeft = (respondBy: string | null, now: Date): number | null =>
  respondBy === null ? null : Date.parse(respondBy) - now.getTime();

/** `mm:ss`, or `0:00` once the time is up. */
export function formatTimeLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** `late` when the time is up, `urgent` in the last three minutes. */
export function urgency(ms: number | null): 'none' | 'ok' | 'urgent' | 'late' {
  if (ms === null) return 'none';
  if (ms <= 0) return 'late';
  return ms <= 3 * 60_000 ? 'urgent' : 'ok';
}

export const RESPONSE_WINDOW_MS = PHARMACY_SHOP_RESPONSE_MINUTES * 60_000;

// ---- Date filter (the API has none: applied to the rows that were loaded) -----------------

export const DATE_RANGES = ['all', 'today', '7d'] as const;
export type DateRange = (typeof DATE_RANGES)[number];

export function inRange(placedAt: string, range: DateRange, now: Date): boolean {
  if (range === 'all') return true;
  const at = Date.parse(placedAt);
  const start = new Date(now);
  if (range === 'today') start.setHours(0, 0, 0, 0);
  else start.setTime(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  return at >= start.getTime();
}

export function filterByDate<T extends Pick<PharmacyShopOrderRow, 'placedAt'>>(
  rows: readonly T[],
  range: DateRange,
  now: Date,
): T[] {
  return rows.filter((r) => inRange(r.placedAt, range, now));
}

/** A reason is long enough to send (the same rule as the API: 3 to 200 characters). */
export function reasonProblem(reason: string, min = 3, max = 200): 'short' | 'long' | null {
  const n = reason.trim().length;
  if (n < min) return 'short';
  return n > max ? 'long' : null;
}

export const formatRupees = (paise: number): string =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
