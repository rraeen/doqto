'use client';

import {
  PharmacyBelowMinimumDetailsSchema,
  PharmacyNotServiceableDetailsSchema,
  PharmacyOutOfStockDetailsSchema,
  PharmacyPriceChangedDetailsSchema,
  isActivePharmacyStatus,
  type CreatePharmacyOrderRequest,
  type CreatePharmacyOrderResponse,
  type PharmacyBelowMinimumDetails,
  type PharmacyNotServiceableDetails,
  type PharmacyOrder,
  type PharmacyOrderStatus,
  type ReportPharmacyProblemRequest,
  type PharmacyOutOfStockDetails,
  type PharmacyPriceChangedDetails,
} from '@doqto/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError, isNetworkError, isTimeoutError } from './api/errors';
import { pharmacyOrdersApi } from './api/lazy';
import { env } from './env';
import { pharmacyCartRootKey } from './pharmacy';
import { payWithRazorpay } from './razorpay';

/**
 * Checkout and payment for a pharmacy order (PH-48). Delivery only and online payment only (owner
 * decisions: Doqto staff deliver, pickup is paid online and collected at the shop). The server's bill is the
 * only bill: the client sends `expectedTotalPaise` for the server to compare, never a total.
 */

// ---- The idempotency key of an attempt -------------------------------------------------------

const ATTEMPT_KEY = 'doqto_pharmacy_checkout_attempt';

interface Attempt {
  signature: string;
  key: string;
}

/** A fresh key: 36 characters of `A-Z a-z 0-9 -`, inside the 8 to 64 the API accepts. */
export function newIdempotencyKey(): string {
  const c = typeof crypto === 'undefined' ? undefined : crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

const read = (): Attempt | null => {
  try {
    const raw = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(ATTEMPT_KEY);
    return raw ? (JSON.parse(raw) as Attempt) : null;
  } catch {
    return null;
  }
};

/**
 * The key for this exact request. A double tap, a retry after a network error or a reload sends the
 * same key, so the server returns the same order. A changed request (another address, a new total)
 * gets a new key, because the same key with a different body is refused.
 */
export function idempotencyKeyFor(body: CreatePharmacyOrderRequest): string {
  const signature = JSON.stringify(body);
  const existing = read();
  if (existing && existing.signature === signature) return existing.key;
  const next: Attempt = { signature, key: newIdempotencyKey() };
  try {
    sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the key lives only for this call.
  }
  return next.key;
}

/** Forget the attempt (the order was placed). */
export function clearCheckoutAttempt() {
  try {
    sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {
    // Nothing to clear.
  }
}

// ---- What went wrong -------------------------------------------------------------------------

export type CheckoutProblem =
  | { kind: 'price_changed'; details: PharmacyPriceChangedDetails }
  | { kind: 'out_of_stock'; details: PharmacyOutOfStockDetails }
  | { kind: 'not_serviceable'; details: PharmacyNotServiceableDetails }
  | { kind: 'below_minimum'; details: PharmacyBelowMinimumDetails }
  | { kind: 'shop_closed' }
  | { kind: 'conflict' }
  | { kind: 'validation'; issues: { path: string; message: string }[] }
  | { kind: 'unauthenticated' }
  | { kind: 'network' }
  | { kind: 'other' };

/** Turns an error from checkout into what the screen should say. */
export function checkoutProblemOf(err: unknown): CheckoutProblem {
  if (isApiError(err)) {
    if (err.code === 'PRICE_CHANGED') {
      const d = PharmacyPriceChangedDetailsSchema.safeParse(err.details);
      if (d.success) return { kind: 'price_changed', details: d.data };
    }
    if (err.code === 'OUT_OF_STOCK') {
      const d = PharmacyOutOfStockDetailsSchema.safeParse(err.details);
      if (d.success) return { kind: 'out_of_stock', details: d.data };
    }
    if (err.code === 'NOT_SERVICEABLE') {
      const d = PharmacyNotServiceableDetailsSchema.safeParse(err.details);
      if (d.success) return { kind: 'not_serviceable', details: d.data };
    }
    if (err.code === 'BELOW_MINIMUM') {
      const d = PharmacyBelowMinimumDetailsSchema.safeParse(err.details);
      if (d.success) return { kind: 'below_minimum', details: d.data };
    }
    if (err.code === 'SHOP_CLOSED') return { kind: 'shop_closed' };
    if (err.code === 'CONFLICT') return { kind: 'conflict' };
    if (err.code === 'UNAUTHENTICATED') return { kind: 'unauthenticated' };
    if (err.code === 'VALIDATION_FAILED') {
      const issues = (err.details.issues ?? []) as { path: string; message: string }[];
      return { kind: 'validation', issues };
    }
    return { kind: 'other' };
  }
  return isNetworkError(err) || isTimeoutError(err) ? { kind: 'network' } : { kind: 'other' };
}

// ---- Hooks -----------------------------------------------------------------------------------

const enabledFlag = () => env.pharmacyEnabled;

export const pharmacyOrderKey = (id: string) => ['pharmacy', 'order', id] as const;
export const pharmacyOrdersRootKey = ['pharmacy', 'orders'] as const;

/** How often an open order is re-read while it is on screen. */
export const ORDERS_POLL_MS = 30_000;

/** Poll while any order shown is still open (not finished); stop when none is. Hidden tabs pause by themselves. */
export function ordersPollInterval(
  statuses: readonly PharmacyOrderStatus[] | undefined,
): number | false {
  return statuses?.some((s) => isActivePharmacyStatus(s)) ? ORDERS_POLL_MS : false;
}

/** One of the patient's orders; data is `null` when there is none. Refreshes while it is open. */
export function usePharmacyOrder(id: string, enabled = true) {
  return useQuery({
    queryKey: pharmacyOrderKey(id),
    queryFn: ({ signal }) => pharmacyOrdersApi.getPharmacyOrder(id, signal),
    enabled: enabledFlag() && enabled && Boolean(id),
    refetchInterval: (query) =>
      ordersPollInterval(query.state.data ? [query.state.data.status] : undefined),
  });
}

/**
 * The patient's orders, open ones first then newest (the server's order), with cursor paging
 * (`fetchNextPage`). Re-read every 30 seconds while any order shown is open.
 */
export function usePharmacyOrders(filter: 'all' | 'active' | 'past' = 'all', enabled = true) {
  return useInfiniteQuery({
    queryKey: [...pharmacyOrdersRootKey, filter] as const,
    queryFn: ({ pageParam, signal }) =>
      pharmacyOrdersApi.listPharmacyOrders({ filter, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabledFlag() && enabled,
    refetchInterval: (query) =>
      ordersPollInterval(query.state.data?.pages.flatMap((p) => p.items.map((o) => o.status))),
  });
}

/** Cancel before packing (PH-53). Refreshes the order and the lists. */
export function useCancelPharmacyOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; reason?: string }) => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      return pharmacyOrdersApi.cancelPharmacyOrder(v.id, v.reason);
    },
    onSuccess: (order) => {
      qc.setQueryData(pharmacyOrderKey(order.id), order);
      void qc.invalidateQueries({ queryKey: pharmacyOrdersRootKey });
    },
  });
}

/** Report a problem with a delivered order (PH-53). */
export function useReportPharmacyProblem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; body: ReportPharmacyProblemRequest }) => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      return pharmacyOrdersApi.reportPharmacyProblem(v.id, v.body);
    },
    onSuccess: (order) => qc.setQueryData(pharmacyOrderKey(order.id), order),
  });
}

/** Answer "some items are unavailable": accept the new total, or decline and get everything back (PH-53). */
export function usePharmacyPartialFillAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; accept: boolean }) => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      return v.accept
        ? pharmacyOrdersApi.acceptPharmacyPartialFill(v.id)
        : pharmacyOrdersApi.declinePharmacyPartialFill(v.id);
    },
    onSuccess: (order) => {
      qc.setQueryData(pharmacyOrderKey(order.id), order);
      void qc.invalidateQueries({ queryKey: pharmacyOrdersRootKey });
    },
  });
}

/**
 * Places the order. The key comes from `idempotencyKeyFor(body)`, so pressing twice or retrying
 * after a network error never makes a second order. The cart is spent on success.
 */
export function useCreatePharmacyOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreatePharmacyOrderRequest) => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      return pharmacyOrdersApi.createPharmacyOrder(body, idempotencyKeyFor(body));
    },
    onSuccess: (res) => {
      clearCheckoutAttempt();
      qc.setQueryData(pharmacyOrderKey(res.order.id), res.order);
      void qc.invalidateQueries({ queryKey: pharmacyCartRootKey });
      void qc.invalidateQueries({ queryKey: pharmacyOrdersRootKey });
    },
    // Stock or prices moved: the cart is stale.
    onError: () => void qc.invalidateQueries({ queryKey: pharmacyCartRootKey }),
  });
}

export type PayResult =
  | { kind: 'paid'; order: PharmacyOrder }
  | { kind: 'dismissed' }
  | { kind: 'failed' }
  | { kind: 'unavailable' };

/**
 * Pays an order that is `payment_pending`: the demo gateway confirms at once; Razorpay opens
 * Checkout and the API verifies the signature (the same two ways booking pays). Resolves with how
 * it ended; a payment that did not finish is not an error, the order simply stays payable.
 */
export function usePayPharmacyOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      response: CreatePharmacyOrderResponse;
      patientName: string;
      patientPhone: string;
    }): Promise<PayResult> => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      const { order, payment } = input.response;
      // Cash on delivery (PH-101) has nothing to pay online: the order is already placed.
      if (!payment) return { kind: 'paid', order };
      if (payment.provider === 'razorpay' && payment.keyId) {
        let result;
        try {
          result = await payWithRazorpay({
            keyId: payment.keyId,
            orderId: payment.orderId,
            amount: payment.amount,
            doctorName: order.shop.name,
            patientName: input.patientName,
            patientPhone: input.patientPhone,
          });
        } catch {
          return { kind: 'unavailable' };
        }
        if (result.kind === 'dismissed') return { kind: 'dismissed' };
        if (result.kind === 'failed') return { kind: 'failed' };
        try {
          const paid = await pharmacyOrdersApi.verifyPharmacyPayment(order.id, {
            razorpayOrderId: result.response.razorpay_order_id,
            razorpayPaymentId: result.response.razorpay_payment_id,
            razorpaySignature: result.response.razorpay_signature,
          });
          return { kind: 'paid', order: paid };
        } catch (err) {
          // A bad signature is a failed payment; anything else (network) is for the screen to show.
          if (isApiError(err, 'VALIDATION_FAILED')) return { kind: 'failed' };
          throw err;
        }
      }
      return { kind: 'paid', order: await pharmacyOrdersApi.payPharmacyOrderDemo(order.id) };
    },
    onSuccess: (result, vars) => {
      if (result.kind === 'paid') qc.setQueryData(pharmacyOrderKey(result.order.id), result.order);
      else void qc.invalidateQueries({ queryKey: pharmacyOrderKey(vars.response.order.id) });
      void qc.invalidateQueries({ queryKey: pharmacyOrdersRootKey });
    },
  });
}

/** Asks for the gateway order again (the same one while it is open) after a failed or dismissed payment. */
export function useRetryPharmacyPayment() {
  return useMutation({
    mutationFn: async (orderId: string) => {
      if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
      return pharmacyOrdersApi.retryPharmacyPayment(orderId);
    },
  });
}
