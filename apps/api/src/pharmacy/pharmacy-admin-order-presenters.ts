import {
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  isPharmacySettlementEligible,
  nextPharmacyStatuses,
  type PharmacyAddressSnapshot,
  type PharmacyAdminOrder,
  type PharmacyAdminOrderRow,
  type PharmacyAdminSupport,
} from '@doqto/shared';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import { toPatientOrder } from './pharmacy-orders.service';
import { respondBy } from './pharmacy-order-presenters';

type Stamped = { createdAt: Date };

/** Which hidden fields this response may include. Both stay hidden unless the caller asked and may see them. */
export interface AdminVisibility {
  phone: boolean;
  address: boolean;
}

const FULL: AdminVisibility = { phone: true, address: true };

/** `+919876543210` becomes `+91******3210`. Anything else is left as it is. */
export function maskIndianPhone(phone: string): string {
  const match = /^\+91(\d{10})$/.exec(phone);
  if (!match) return phone;
  return `+91******${match[1]!.slice(-4)}`;
}

/** Area and PIN stay. The street, the name and the map pin do not. */
export function maskAdminAddress(
  address: PharmacyAddressSnapshot,
): NonNullable<PharmacyAdminOrder['address']> {
  return {
    ...address,
    name: '**',
    phone: maskIndianPhone(address.phone),
    line1: '***',
    line2: null,
    location: null,
  };
}

/** When the shop handed the order over (the `dispatched` entry of its history), or `null`. */
export function dispatchedAt(o: PharmacyOrderDocument): string | null {
  const at = [...o.statusHistory].reverse().find((h) => h.status === 'dispatched')?.at;
  return at ? at.toISOString() : null;
}

/** When Doqto delivered it, or `null`. */
export function deliveredAtOf(o: PharmacyOrderDocument): string | null {
  const at =
    o.deliveredAt ??
    [...o.statusHistory].reverse().find((h) => h.status === 'delivered' || h.status === 'picked_up')
      ?.at;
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
export interface SupportExtras {
  ledger: readonly { type: string; amountPaise: number; at: Date }[];
  invoiceNumber: string | null;
}

/** Refunds, ledger and invoice for support: amounts, statuses and reasons only, no ids or keys. */
export function toSupport(
  o: PharmacyOrderDocument,
  extras: SupportExtras = { ledger: [], invoiceNumber: null },
): PharmacyAdminSupport {
  const pay = o.payment;
  return {
    paymentAttempts: (pay.previousGatewayOrderIds?.length ?? 0) + 1,
    paidPaise: pay.paidAt ? pay.amountPaise : 0,
    refunds: (pay.refunds ?? []).map((r) => ({
      amountPaise: r.amountPaise,
      status: r.status,
      reason: r.reason,
      at: r.at.toISOString(),
    })),
    ledger: extras.ledger.map((e) => ({
      type: e.type,
      amountPaise: e.amountPaise,
      at: e.at.toISOString(),
    })),
    invoiceNumber: extras.invoiceNumber,
  };
}

export function toAdminOrder(
  o: PharmacyOrderDocument,
  patientName: string,
  extras?: SupportExtras,
  visibility: AdminVisibility = FULL,
): PharmacyAdminOrder {
  const p = toPatientOrder(o, () => null);
  const address = p.address
    ? visibility.address
      ? { ...p.address, phone: visibility.phone ? p.address.phone : maskIndianPhone(p.address.phone) }
      : maskAdminAddress(p.address)
    : null;
  return {
    id: p.id,
    number: p.number,
    status: p.status,
    fulfilment: p.fulfilment,
    items: p.items,
    bill: p.bill,
    payment: p.payment,
    cod: p.cod,
    note: p.note,
    reason: p.reason,
    statusHistory: p.statusHistory,
    partialFill: p.partialFill,
    dispute: p.dispute,
    placedAt: p.placedAt,
    updatedAt: p.updatedAt,
    shop: p.shop,
    patientName,
    patientPhone: visibility.phone ? p.phone : maskIndianPhone(p.phone),
    address,
    otpAttemptsLeft: otpAttemptsLeft(o),
    dispatchedAt: dispatchedAt(o),
    deliveredAt: deliveredAtOf(o),
    otpLocked: Boolean(o.otpLockedAt),
    deliveredTo: (o.deliveredTo as PharmacyAdminOrder['deliveredTo']) ?? null,
    deliveredByName: o.deliveredByName ?? null,
    assignments: (o.assignmentHistory ?? []).map((h) => ({
      action: h.action,
      accountId: h.accountId,
      name: h.name,
      at: new Date(h.at).toISOString(),
      byAccountId: h.byAccountId,
      reason: h.reason,
    })),
    support: toSupport(o, extras),
    actions: nextPharmacyStatuses(o.status, 'doqto_delivery').filter(
      // The pickup moves belong to the shop; Doqto may only cancel a pickup order.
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
