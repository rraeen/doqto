import {
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  isPharmacySettlementEligible,
  nextPharmacyStatuses,
  type PharmacyAdminOrder,
  type PharmacyAdminOrderRow,
} from '@doqto/shared';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import { toPatientOrder } from './pharmacy-orders.service';
import { respondBy } from './pharmacy-order-presenters';

type Stamped = { createdAt: Date };

/** When the shop handed the order over (the `dispatched` entry of its history), or `null`. */
export function dispatchedAt(o: PharmacyOrderDocument): string | null {
  const at = [...o.statusHistory].reverse().find((h) => h.status === 'dispatched')?.at;
  return at ? at.toISOString() : null;
}

/** When Doqto delivered it, or `null`. */
export function deliveredAtOf(o: PharmacyOrderDocument): string | null {
  const at =
    o.deliveredAt ?? [...o.statusHistory].reverse().find((h) => h.status === 'delivered')?.at;
  return at ? at.toISOString() : null;
}

/** Wrong codes left while the order is out for delivery (0 when locked), else `null`. */
export function otpAttemptsLeft(o: PharmacyOrderDocument): number | null {
  if (o.status !== 'out_for_delivery') return null;
  if (o.otpLockedAt) return 0;
  return Math.max(0, PHARMACY_DELIVERY_OTP_ATTEMPTS - (o.otpAttempts ?? 0));
}

/**
 * What Doqto delivery and support see: where to collect from, where to deliver, whom to call, the
 * money. Built field by field, so the delivery OTP (hash or sealed copy), gateway and payment ids,
 * the idempotency key and the user id can never leak.
 */
export function toAdminOrder(o: PharmacyOrderDocument, patientName: string): PharmacyAdminOrder {
  const p = toPatientOrder(o, () => null);
  return {
    id: p.id,
    number: p.number,
    status: p.status,
    fulfilment: p.fulfilment,
    items: p.items,
    bill: p.bill,
    payment: p.payment,
    note: p.note,
    reason: p.reason,
    statusHistory: p.statusHistory,
    partialFill: p.partialFill,
    dispute: p.dispute,
    placedAt: p.placedAt,
    updatedAt: p.updatedAt,
    shop: p.shop,
    patientName,
    patientPhone: p.phone,
    address: p.address,
    otpAttemptsLeft: otpAttemptsLeft(o),
    dispatchedAt: dispatchedAt(o),
    deliveredAt: deliveredAtOf(o),
    otpLocked: Boolean(o.otpLockedAt),
    actions: nextPharmacyStatuses(o.status, 'doqto_delivery').filter(
      // The pickup move has no route (pending owner decision).
      (to) => to !== 'ready_for_pickup' && to !== 'picked_up',
    ),
    settlementEligible: isPharmacySettlementEligible(o.status),
  };
}

export function toAdminOrderRow(
  o: PharmacyOrderDocument,
  patientName: string,
): PharmacyAdminOrderRow {
  return {
    id: o._id.toHexString(),
    number: o.number,
    status: o.status,
    patientName,
    itemCount: o.items.reduce((n, i) => n + i.qty, 0),
    totalPaise: o.bill.totalPaise,
    placedAt: (o as unknown as Stamped).createdAt.toISOString(),
    respondBy: respondBy(o),
    shopName: o.shop.name,
    pincode: (o.address as { pincode?: string } | null)?.pincode ?? null,
    patientPhone: o.phone,
    dispatchedAt: dispatchedAt(o),
    deliveredAt: deliveredAtOf(o),
    otpLocked: Boolean(o.otpLockedAt),
  };
}
