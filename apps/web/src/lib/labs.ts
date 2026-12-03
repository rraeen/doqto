'use client';

import type {
  CreateLabBookingRequest,
  LabBooking,
  RescheduleLabBookingRequest,
} from '@doqto/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from './api/errors';
import { labsApi } from './api/lazy';
import { payWithRazorpay } from './razorpay';

/**
 * Fetches a short-lived link to the report and saves the file. Demo storage is served by the API;
 * reaching it through `/api/v1` keeps it on this site's origin, so the browser saves it instead of
 * blocking a new tab (the same way Records downloads).
 */
export async function downloadLabReport(id: string): Promise<void> {
  const link = await labsApi.getLabReportLink(id);
  const url = new URL(link.url);
  const href = url.pathname.startsWith('/api/v1/demo-storage/')
    ? `${url.pathname}${url.search}`
    : link.url;
  const a = document.createElement('a');
  a.href = href;
  a.download = link.fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Keeps a copy of the lab report in the patient's Records, and refreshes the Records list. */
export function useSaveLabReportToRecords(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => labsApi.saveLabReportToRecords(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['records'] }),
  });
}

export const labsKey = (city?: string) => ['labs', city ?? 'all'] as const;
export const labKey = (slug: string) => ['lab', slug] as const;
export const myLabBookingsKey = ['lab-bookings'] as const;
export const myLabBookingKey = (id: string) => ['lab-bookings', id] as const;

/** One row per matching test. `city` only matters for "nearest", where its labs come first. */
export function useLabCompare(q: string, sort: 'price' | 'nearest', city = '') {
  const near = sort === 'nearest' ? city.trim() : '';
  return useQuery({
    queryKey: ['labs', 'compare', q, sort, near],
    queryFn: ({ signal }) =>
      labsApi.compareLabs({ q, sort, ...(near ? { city: near } : {}) }, signal),
    enabled: q.trim().length >= 2,
    staleTime: 60_000,
  });
}

/** The approved labs. The text is matched against test names, lab names and cities. */
export function useLabs(q?: string) {
  return useQuery({
    queryKey: labsKey(q),
    queryFn: ({ signal }) => labsApi.listLabs(q, signal),
    staleTime: 60_000,
  });
}

/** Labs for a city and a test or name. Used by the search page. */
export function useLabSearch(input: { city?: string; q?: string }, enabled = true) {
  return useQuery({
    queryKey: ['labs', 'search', input.city ?? '', input.q ?? ''],
    queryFn: ({ signal }) => labsApi.listLabs(input, signal),
    enabled,
    staleTime: 60_000,
  });
}

export function useLab(slug: string) {
  return useQuery({
    queryKey: labKey(slug),
    queryFn: ({ signal }) => labsApi.getLab(slug, signal),
    staleTime: 60_000,
  });
}

export function useMyLabBookings(enabled: boolean) {
  return useQuery({
    queryKey: myLabBookingsKey,
    queryFn: ({ signal }) => labsApi.listMyLabBookings(signal),
    enabled,
    // The lab answers while the patient is looking.
    refetchInterval: 30_000,
  });
}

export function useMyLabBooking(id: string, enabled: boolean) {
  return useQuery({
    queryKey: myLabBookingKey(id),
    queryFn: ({ signal }) => labsApi.getMyLabBooking(id, signal),
    enabled,
    refetchInterval: 30_000,
  });
}

/** Lab staff who opened this report. Empty until someone at the lab opens it. */
export function useLabReportOpens(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...myLabBookingKey(id), 'access'],
    queryFn: ({ signal }) => labsApi.listLabReportOpens(id, signal),
    enabled,
  });
}

export function useCreateLabBooking(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateLabBookingRequest) => labsApi.createLabBooking(slug, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: myLabBookingsKey }),
  });
}

export function useRescheduleLabBooking(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RescheduleLabBookingRequest) => labsApi.rescheduleLabBooking(id, body),
    onSuccess: (b) => {
      qc.setQueryData(myLabBookingKey(id), b);
      void qc.invalidateQueries({ queryKey: myLabBookingsKey });
    },
  });
}

export function useCancelLabBooking(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => labsApi.cancelLabBooking(id),
    onSuccess: (b) => {
      qc.setQueryData(myLabBookingKey(id), b);
      void qc.invalidateQueries({ queryKey: myLabBookingsKey });
    },
  });
}

export type LabPayResult =
  | { kind: 'paid'; booking: LabBooking }
  | { kind: 'dismissed' }
  | { kind: 'failed' }
  | { kind: 'unavailable' };

/**
 * Pays a `payment_pending` booking (LB-35), the same two ways a pharmacy order is paid: the demo
 * gateway confirms at once; Razorpay opens Checkout and the API verifies the signature. A payment
 * that did not finish is not an error: the booking stays payable until its time runs out. After a
 * failed attempt the API is asked for a fresh gateway order first.
 */
export function usePayLabBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { booking: LabBooking; patientPhone?: string }): Promise<LabPayResult> => {
      let booking = input.booking;
      if (booking.status !== 'payment_pending') return { kind: 'paid', booking };
      if (booking.onlinePayment?.status === 'failed' || !booking.onlinePayment?.checkout) {
        booking = await labsApi.retryLabPayment(booking.id);
      }
      const checkout = booking.onlinePayment?.checkout;
      if (!checkout) return { kind: 'paid', booking };
      if (checkout.provider === 'razorpay' && checkout.keyId) {
        let result;
        try {
          result = await payWithRazorpay({
            keyId: checkout.keyId,
            orderId: checkout.orderId,
            amount: checkout.amount,
            doctorName: booking.lab.name,
            patientName: booking.patientName,
            patientPhone: input.patientPhone ?? '',
          });
        } catch {
          return { kind: 'unavailable' };
        }
        if (result.kind === 'dismissed') return { kind: 'dismissed' };
        if (result.kind === 'failed') return { kind: 'failed' };
        try {
          const paid = await labsApi.verifyLabPayment(booking.id, {
            razorpayOrderId: result.response.razorpay_order_id,
            razorpayPaymentId: result.response.razorpay_payment_id,
            razorpaySignature: result.response.razorpay_signature,
          });
          return { kind: 'paid', booking: paid };
        } catch (err) {
          if (isApiError(err, 'VALIDATION_FAILED')) return { kind: 'failed' };
          throw err;
        }
      }
      return { kind: 'paid', booking: await labsApi.payLabBookingDemo(booking.id) };
    },
    onSuccess: (result, vars) => {
      if (result.kind === 'paid') qc.setQueryData(myLabBookingKey(result.booking.id), result.booking);
      else void qc.invalidateQueries({ queryKey: myLabBookingKey(vars.booking.id) });
      void qc.invalidateQueries({ queryKey: myLabBookingsKey });
    },
  });
}
