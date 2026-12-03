import {
  AdminPaymentDetailSchema,
  AdminPaymentPageSchema,
  AdminRefundRetryResultSchema,
  ENDPOINTS,
  type AdminPaymentDetail,
  type AdminPaymentPage,
  type AdminRefundRetryRequest,
  type AdminRefundRetryResult,
  type PaymentStatus,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface PaymentsQuery {
  status?: PaymentStatus;
  /** The IST day the payment was started, `YYYY-MM-DD`. */
  day?: string;
  cursor?: string | null;
}

/** What the payments screens need from the server (AD-04). Tests pass their own. */
export interface PaymentsAdminClient {
  list(query: PaymentsQuery): Promise<AdminPaymentPage>;
  get(id: string): Promise<AdminPaymentDetail>;
  retry(id: string, body: AdminRefundRetryRequest): Promise<AdminRefundRetryResult>;
}

export const adminPaymentsKey = ['admin', 'payments'] as const;

const paths = ENDPOINTS.platform;

export const paymentsAdminClient: PaymentsAdminClient = {
  list: ({ status, day, cursor }) =>
    apiRequest(paths.payments, {
      query: {
        ...(status ? { status } : {}),
        ...(day ? { day } : {}),
        ...(cursor ? { cursor } : {}),
      },
      schema: AdminPaymentPageSchema,
    }),
  get: (id) => apiRequest(paths.payment(id), { schema: AdminPaymentDetailSchema }),
  retry: (id, body) =>
    apiRequest(paths.paymentRefundRetry(id), {
      method: 'POST',
      body,
      schema: AdminRefundRetryResultSchema,
    }),
};
