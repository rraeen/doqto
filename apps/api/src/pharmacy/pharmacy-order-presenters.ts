import {
  PHARMACY_PICKUP_CODE_ATTEMPTS,
  PHARMACY_SHOP_RESPONSE_MINUTES,
  hasPermission,
  isPharmacySettlementEligible,
  nextPharmacyStatuses,
  type PharmacyOrderStatus,
  type PharmacyShopOrder,
  type PharmacyShopOrderRow,
  type Workspace,
} from '@doqto/shared';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import { pickupBy, toPatientOrder } from './pharmacy-orders.service';

type Stamped = { createdAt: Date; updatedAt: Date };
const stamps = (o: PharmacyOrderDocument) => o as unknown as Stamped;

/** The permission a shop member needs for each move (PH-22): dispatch has its own. */
const PERMISSION_OF_MOVE: Partial<Record<PharmacyOrderStatus, string>> = {
  accepted: 'orders',
  rejected: 'orders',
  packed: 'orders',
  cancelled: 'orders',
  dispatched: 'dispatch',
  ready_for_pickup: 'orders',
  picked_up: 'orders',
};

/** When the shop must answer a paid, waiting order by; `null` once it has answered. */
export function respondBy(o: PharmacyOrderDocument): string | null {
  if (o.status !== 'placed') return null;
  const from = o.payment.paidAt ?? stamps(o).createdAt;
  return new Date(from.getTime() + PHARMACY_SHOP_RESPONSE_MINUTES * 60_000).toISOString();
}

/** What the shop may do with the order now, for this member: the table, the fulfilment and the permission. */
export function shopActions(
  o: PharmacyOrderDocument,
  member: Pick<Workspace, 'role' | 'permissions'>,
): PharmacyOrderStatus[] {
  return nextPharmacyStatuses(o.status, 'shop').filter((to) => {
    // Nothing is packed while the patient is deciding about unavailable items (PH-51).
    if (to === 'packed' && o.partialFill?.status === 'awaiting_patient') return false;
    if (to === 'dispatched' && o.fulfilment !== 'delivery') return false;
    if (to === 'picked_up' && o.fulfilment !== 'pickup') return false;
    if (to === 'ready_for_pickup' && o.fulfilment !== 'pickup') return false;
    const need = PERMISSION_OF_MOVE[to];
    return need === undefined || hasPermission(member, need);
  });
}

/** Wrong pickup codes left before the order locks (`ready_for_pickup` only), else `null`. */
export function pickupAttemptsLeft(o: PharmacyOrderDocument): number | null {
  if (o.status !== 'ready_for_pickup') return null;
  if (o.otpLockedAt) return 0;
  return Math.max(0, PHARMACY_PICKUP_CODE_ATTEMPTS - (o.otpAttempts ?? 0));
}

/**
 * The shop's view of an order (PH-46): the patient's name, phone and address, the lines, the bill
 * and the payment status. Built field by field, so nothing else can leak: no delivery OTP (hash or
 * sealed copy), no gateway or payment ids, no idempotency key, no user id.
 */
export function toShopOrder(
  o: PharmacyOrderDocument,
  patientName: string,
  member: Pick<Workspace, 'role' | 'permissions'>,
): PharmacyShopOrder {
  const patient = toPatientOrder(o, () => null);
  return {
    id: patient.id,
    number: patient.number,
    status: patient.status,
    fulfilment: patient.fulfilment,
    items: patient.items,
    bill: patient.bill,
    payment: patient.payment,
    cod: patient.cod,
    note: patient.note,
    reason: patient.reason,
    statusHistory: patient.statusHistory,
    partialFill: patient.partialFill,
    dispute: patient.dispute,
    placedAt: patient.placedAt,
    updatedAt: patient.updatedAt,
    patientName,
    patientPhone: patient.phone,
    address: patient.address,
    respondBy: respondBy(o),
    actions: shopActions(o, member),
    settlementEligible: isPharmacySettlementEligible(o.status),
    pickupAttemptsLeft: pickupAttemptsLeft(o),
    pickupLocked: o.status === 'ready_for_pickup' ? Boolean(o.otpLockedAt) : false,
    pickupBy: pickupBy(o),
  };
}

export function toShopOrderRow(
  o: PharmacyOrderDocument,
  patientName: string,
): PharmacyShopOrderRow {
  return {
    id: o._id.toHexString(),
    number: o.number,
    status: o.status,
    fulfilment: o.fulfilment,
    patientName,
    itemCount: o.items.reduce((n, i) => n + i.qty, 0),
    totalPaise: o.bill.totalPaise,
    placedAt: stamps(o).createdAt.toISOString(),
    respondBy: respondBy(o),
  };
}
