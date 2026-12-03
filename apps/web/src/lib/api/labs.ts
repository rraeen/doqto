import {
  ENDPOINTS,
  HealthRecordSchema,
  LabBookingListSchema,
  LabBookingSchema,
  LabInvoiceSchema,
  type LabInvoice,
  LabCompareListSchema,
  LabListSchema,
  LabProfileSchema,
  LabReportAccessListSchema,
  LabReportLinkSchema,
  type CreateLabBookingRequest,
  type HealthRecord,
  type LabBooking,
  type LabBookingList,
  type LabCompareList,
  type LabList,
  type RescheduleLabBookingRequest,
  type LabProfile,
  type LabReportAccessList,
  type LabReportLink,
  type VerifyLabPaymentRequest,
} from '@doqto/shared';
import { apiRequest } from './client';

/** `q` searches test names, lab names and cities. `city` narrows to one city. */
export function listLabs(
  query?: string | { q?: string; city?: string },
  signal?: AbortSignal,
): Promise<LabList> {
  const params =
    typeof query === 'string'
      ? query
        ? { q: query }
        : {}
      : {
          ...(query?.q ? { q: query.q } : {}),
          ...(query?.city ? { city: query.city } : {}),
        };
  return apiRequest(ENDPOINTS.labs.list, {
    query: params,
    schema: LabListSchema,
    signal,
  });
}

export function getLab(slug: string, signal?: AbortSignal): Promise<LabProfile> {
  return apiRequest(ENDPOINTS.labs.one(slug), { schema: LabProfileSchema, signal });
}

/** A request the lab accepts or rejects. With `paymentMethod: 'online'` it waits for the payment first (LB-35). */
export function createLabBooking(slug: string, body: CreateLabBookingRequest): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.labs.book(slug), { method: 'POST', body, schema: LabBookingSchema });
}

export function listMyLabBookings(signal?: AbortSignal): Promise<LabBookingList> {
  return apiRequest(ENDPOINTS.myLabBookings, { schema: LabBookingListSchema, signal });
}

export function getMyLabBooking(id: string, signal?: AbortSignal): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBooking(id), { schema: LabBookingSchema, signal });
}

/** The invoice of a paid booking (LB-38). 404 while invoices are off; 409 until it qualifies. */
export function getMyLabInvoice(id: string, signal?: AbortSignal): Promise<LabInvoice> {
  return apiRequest(ENDPOINTS.myLabBookingInvoice(id), { schema: LabInvoiceSchema, signal });
}

export function compareLabs(
  query: { q: string; sort?: 'price' | 'nearest'; city?: string },
  signal?: AbortSignal,
): Promise<LabCompareList> {
  return apiRequest(ENDPOINTS.labs.compare, {
    query: {
      q: query.q,
      ...(query.sort ? { sort: query.sort } : {}),
      ...(query.city ? { city: query.city } : {}),
    },
    schema: LabCompareListSchema,
    signal,
  });
}

export function rescheduleLabBooking(id: string, body: RescheduleLabBookingRequest): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBookingReschedule(id), {
    method: 'POST',
    body,
    schema: LabBookingSchema,
  });
}

export function cancelLabBooking(id: string): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBookingCancel(id), {
    method: 'POST',
    body: {},
    schema: LabBookingSchema,
  });
}

/** Keeps a copy of the report in the patient's Records (again, if they deleted it). */
export function saveLabReportToRecords(id: string): Promise<HealthRecord> {
  return apiRequest(ENDPOINTS.myLabBookingToRecords(id), {
    method: 'POST',
    body: {},
    schema: HealthRecordSchema,
  });
}

export function getLabReportLink(id: string): Promise<LabReportLink> {
  return apiRequest(ENDPOINTS.myLabBookingReport(id), { schema: LabReportLinkSchema });
}

/** Who from the lab opened this report. */
export function listLabReportOpens(id: string, signal?: AbortSignal): Promise<LabReportAccessList> {
  return apiRequest(ENDPOINTS.myLabBookingAccess(id), { schema: LabReportAccessListSchema, signal });
}

/** Demo mode payment of a `payment_pending` booking: it becomes `requested`. */
export function payLabBookingDemo(id: string): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBookingPayDemo(id), {
    method: 'POST',
    body: {},
    schema: LabBookingSchema,
  });
}

/** The Razorpay Checkout result; the API checks the signature. */
export function verifyLabPayment(id: string, body: VerifyLabPaymentRequest): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBookingPayVerify(id), {
    method: 'POST',
    body,
    schema: LabBookingSchema,
  });
}

/** Pay again after a failed or abandoned payment, inside the payment window. */
export function retryLabPayment(id: string): Promise<LabBooking> {
  return apiRequest(ENDPOINTS.myLabBookingPayRetry(id), {
    method: 'POST',
    body: {},
    schema: LabBookingSchema,
  });
}
