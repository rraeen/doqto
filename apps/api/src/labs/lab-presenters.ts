import {
  LAB_PAYMENT_WINDOW_MINUTES,
  type LabBooking as LabBookingDto,
  type LabOnlinePayment,
  type LabRefund,
  type LabCatalogue,
  type LabConsoleBooking,
  type LabTest as LabTestDto,
} from '@doqto/shared';
import type {
  LabBookingDocument,
  LabCategoryDocument,
  LabDocument,
  LabTestDocument,
} from './lab.schema';

export function toLabTest(t: LabTestDocument, categoryName: string | null): LabTestDto {
  return {
    id: t._id.toHexString(),
    name: t.name,
    categoryId: t.categoryId?.toHexString() ?? null,
    categoryName,
    pricePaise: t.pricePaise,
    sampleType: t.sampleType ?? null,
    preparation: t.preparation ?? null,
    turnaroundHours: t.turnaroundHours ?? null,
    homeCollection: t.homeCollection,
    active: t.active,
  };
}

export function toCatalogue(
  categories: LabCategoryDocument[],
  tests: LabTestDocument[],
): LabCatalogue {
  const names = new Map(categories.map((c) => [c._id.toHexString(), c.name]));
  return {
    categories: categories
      .map((c) => ({ id: c._id.toHexString(), name: c.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    tests: tests
      .map((t) => toLabTest(t, t.categoryId ? (names.get(t.categoryId.toHexString()) ?? null) : null))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** When an online booking must have been paid by: its own window (AD-06), else the built-in one. */
export function labPaymentDeadline(b: LabBookingDocument): Date {
  const createdAt = (b as unknown as { createdAt: Date }).createdAt;
  const minutes = b.onlinePayment?.windowMinutes ?? LAB_PAYMENT_WINDOW_MINUTES;
  return new Date(createdAt.getTime() + minutes * 60_000);
}

/**
 * The online payment (LB-35). `checkout` (the gateway order to pay) only for the patient and only
 * while the booking waits for the payment; `keyId` is the Razorpay public key, `null` in demo.
 */
export function toOnlinePayment(
  b: LabBookingDocument,
  checkout?: { keyId: string | null },
): LabOnlinePayment | null {
  const p = b.onlinePayment;
  if (!p) return null;
  const waiting = b.status === 'payment_pending';
  return {
    status: p.status,
    amountPaise: p.amountPaise,
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    payBy: waiting ? labPaymentDeadline(b).toISOString() : null,
    checkout:
      waiting && checkout
        ? {
            provider: p.gateway,
            orderId: p.gatewayOrderId,
            amount: p.amountPaise,
            currency: 'INR',
            keyId: p.gateway === 'razorpay' ? checkout.keyId : null,
          }
        : null,
    refund: toLabRefund(b),
  };
}

/** The refund of the online payment (LB-36), once one is owed. A gateway retry still reads `pending`. */
export function toLabRefund(b: LabBookingDocument): LabRefund | null {
  const r = b.onlinePayment?.refunds?.[0];
  if (!r) return null;
  return {
    status: r.status === 'processed' ? 'processed' : 'pending',
    amountPaise: r.amountPaise,
    reason: r.reason,
    requestedAt: r.at.toISOString(),
    processedAt: r.processedAt ? r.processedAt.toISOString() : null,
  };
}

/** The booking as the patient sees it. Pass `checkout` to include the gateway order to pay. */
export function toLabBooking(
  b: LabBookingDocument,
  lab: Pick<LabDocument, '_id' | 'slug' | 'name' | 'cityLabel'>,
  checkout?: { keyId: string | null },
): LabBookingDto {
  return {
    id: b._id.toHexString(),
    code: b.code,
    status: b.status,
    lab: { id: lab._id.toHexString(), slug: lab.slug, name: lab.name, city: lab.cityLabel },
    patientName: b.patientName,
    items: b.items.map((i) => ({
      testId: i.testId.toHexString(),
      name: i.name,
      pricePaise: i.pricePaise,
    })),
    totalPaise: b.totalPaise,
    collection: { mode: b.mode, date: b.date, window: b.window, address: b.address ?? null },
    note: b.note ?? null,
    rejectReason: b.rejectReason ?? null,
    history: b.statusHistory.map((h) => ({
      status: h.status,
      at: h.at.toISOString(),
      ...(h.date ? { date: h.date } : {}),
      ...(h.window ? { window: h.window } : {}),
      ...(h.note ? { note: h.note } : {}),
    })),
    reportReady: Boolean(b.reportKey) && (b.status === 'report_ready' || b.status === 'completed'),
    payment: b.payment
      ? {
          amountPaise: b.payment.amountPaise,
          mode: b.payment.mode,
          reason: b.payment.reason ?? null,
          paidAt: b.payment.paidAt.toISOString(),
        }
      : null,
    paymentMethod: b.paymentMethod ?? 'at_lab',
    onlinePayment: toOnlinePayment(b, checkout),
    createdAt: (b as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}

/** The booking as the lab sees it, with the patient's contact and who collects. */
export function toConsoleBooking(
  b: LabBookingDocument,
  assignee: { id: string; name: string } | null,
): LabConsoleBooking {
  const { lab: _lab, ...rest } = toLabBooking(b, {
    _id: b.labId,
    slug: '',
    name: '',
    cityLabel: '',
  });
  return {
    ...rest,
    patientPhone: b.patientPhone,
    assignedTo: assignee ? { accountId: assignee.id, name: assignee.name } : null,
    arrivedAt: b.arrivedAt?.toISOString() ?? null,
    reportUploadedAt: b.reportUploadedAt?.toISOString() ?? null,
  };
}
