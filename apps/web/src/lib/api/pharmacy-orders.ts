import {
  ApiErrorSchema,
  CreatePharmacyOrderResponseSchema,
  ENDPOINTS,
  IDEMPOTENCY_KEY_HEADER,
  PharmacyOrderPageSchema,
  PharmacyOrderSchema,
  type CreatePharmacyOrderRequest,
  type CreatePharmacyOrderResponse,
  type PharmacyOrder,
  type PharmacyOrderPage,
  type ReportPharmacyProblemRequest,
  type VerifyPharmacyPaymentRequest,
} from '@doqto/shared';
import { apiRequest, buildUrl, refreshNow } from './client';
import { ApiError, ContractError, isApiError } from './errors';

/**
 * Pharmacy orders (contract 6.28.0): checkout, payment and reading an order. Totals always come
 * from the server; the client only sends `expectedTotalPaise` for it to compare.
 */

const routes = ENDPOINTS.myPharmacyOrders;

/**
 * Places the order. Needs the `Idempotency-Key` header, which the shared client cannot send yet
 * (`RequestOptions` has no `headers`), so this one call does its own fetch: same cookies, one
 * refresh-and-retry on 401, the same error envelope. Sending the same key and body again returns
 * the same answer and never a second order.
 */
export async function createPharmacyOrder(
  body: CreatePharmacyOrderRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<CreatePharmacyOrderResponse> {
  const send = () =>
    fetch(buildUrl(routes.list), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(body),
      signal,
    });
  let res = await send();
  if (res.status === 401 && (await refreshNow())) res = await send();
  if (!res.ok) {
    const payload: unknown = await res.json().catch(() => undefined);
    const parsed = ApiErrorSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      throw new ApiError(res.status, code, message, details ?? {});
    }
    throw new ApiError(
      res.status,
      res.status >= 500 ? 'INTERNAL' : `HTTP_${res.status}`,
      res.statusText || 'Request failed',
      {},
    );
  }
  const parsed = CreatePharmacyOrderResponseSchema.safeParse(await res.json());
  if (!parsed.success) throw new ContractError(routes.list, parsed.error.issues);
  return parsed.data;
}

/** Demo mode payment: the order becomes `placed`. */
export function payPharmacyOrderDemo(id: string): Promise<PharmacyOrder> {
  return apiRequest(routes.payDemo(id), { method: 'POST', body: {}, schema: PharmacyOrderSchema });
}

/** The Razorpay Checkout result; the API checks the signature. */
export function verifyPharmacyPayment(
  id: string,
  body: VerifyPharmacyPaymentRequest,
): Promise<PharmacyOrder> {
  return apiRequest(routes.payVerify(id), { method: 'POST', body, schema: PharmacyOrderSchema });
}

/** Pay again after a failed or abandoned payment, inside the payment window. */
export function retryPharmacyPayment(id: string): Promise<CreatePharmacyOrderResponse> {
  return apiRequest(routes.payRetry(id), {
    method: 'POST',
    body: {},
    schema: CreatePharmacyOrderResponseSchema,
  });
}

/** One of the patient's orders, `null` when there is none. */
export async function getPharmacyOrder(
  id: string,
  signal?: AbortSignal,
): Promise<PharmacyOrder | null> {
  try {
    return await apiRequest(routes.one(id), { schema: PharmacyOrderSchema, signal });
  } catch (err) {
    if (isApiError(err, 'NOT_FOUND')) return null;
    throw err;
  }
}

/** The patient's orders, newest first. */
export function listPharmacyOrders(
  query: { filter?: 'all' | 'active' | 'past'; cursor?: string },
  signal?: AbortSignal,
): Promise<PharmacyOrderPage> {
  return apiRequest(routes.list, {
    query: { filter: query.filter, cursor: query.cursor },
    schema: PharmacyOrderPageSchema,
    signal,
  });
}

// ---- After the order is placed (PH-49, PH-53) ------------------------------------------------

/** Cancel before the shop packs it. The reason is optional for the patient. */
export function cancelPharmacyOrder(id: string, reason?: string): Promise<PharmacyOrder> {
  return apiRequest(routes.cancel(id), {
    method: 'POST',
    body: reason ? { reason } : {},
    schema: PharmacyOrderSchema,
  });
}

/** Report a problem with a delivered order (within the window); it goes to Doqto support. */
export function reportPharmacyProblem(
  id: string,
  body: ReportPharmacyProblemRequest,
): Promise<PharmacyOrder> {
  return apiRequest(routes.reportProblem(id), {
    method: 'POST',
    body,
    schema: PharmacyOrderSchema,
  });
}

/** Accept the order without the items the shop marked unavailable (the total is recalculated). */
export function acceptPharmacyPartialFill(id: string): Promise<PharmacyOrder> {
  return apiRequest(routes.partialFillAccept(id), {
    method: 'POST',
    body: {},
    schema: PharmacyOrderSchema,
  });
}

/** Decline: the whole order is cancelled and refunded. */
export function declinePharmacyPartialFill(id: string): Promise<PharmacyOrder> {
  return apiRequest(routes.partialFillDecline(id), {
    method: 'POST',
    body: {},
    schema: PharmacyOrderSchema,
  });
}

/**
 * The tax invoice of a delivered order, as a file (a PDF). The shared client reads JSON only, so
 * this fetches the bytes itself, with the same cookies and one refresh-and-retry on 401.
 */
export async function fetchPharmacyInvoice(id: string): Promise<{ blob: Blob; fileName: string }> {
  const send = () => fetch(buildUrl(routes.invoice(id)), { credentials: 'include' });
  let res = await send();
  if (res.status === 401 && (await refreshNow())) res = await send();
  if (!res.ok) {
    const payload: unknown = await res.json().catch(() => undefined);
    const parsed = ApiErrorSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      throw new ApiError(res.status, code, message, details ?? {});
    }
    throw new ApiError(res.status, `HTTP_${res.status}`, res.statusText || 'Request failed', {});
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? `invoice-${id}.pdf`;
  return { blob: await res.blob(), fileName: name };
}
