import {
  ENDPOINTS,
  FailPharmacyDeliveryRequestSchema,
  PharmacyAdminOrderSchema,
  PharmacyAssignmentBatchSchema,
  PharmacyMyDaySchema,
  PharmacyMyDeliveriesSchema,
  type PharmacyMyDay,
  type PharmacyMyDeliveries,
} from '@doqto/shared';
import { apiRequest } from '../api';

export const myDeliveriesKey = ['admin', 'my-deliveries'] as const;

export interface MyDeliveriesClient {
  list(): Promise<PharmacyMyDeliveries>;
  day(): Promise<PharmacyMyDay>;
  pickedUp(id: string): Promise<unknown>;
  deliver(
    id: string,
    body: { otp: string; cashCollectedPaise?: number; receivedBy?: string; relation?: string; note?: string },
  ): Promise<unknown>;
  fail(id: string, reason: 'nobody_home' | 'wrong_address' | 'patient_refused' | 'other'): Promise<unknown>;
}

const paths = ENDPOINTS.platform;

export const realMyDeliveriesClient: MyDeliveriesClient = {
  list: () => apiRequest(paths.pharmacyOrderMine, { schema: PharmacyMyDeliveriesSchema }),
  day: () => apiRequest(paths.pharmacyOrderMyDay, { schema: PharmacyMyDaySchema }),
  pickedUp: (id) =>
    apiRequest(paths.pharmacyOrderOutForDelivery(id), { method: 'POST', schema: PharmacyAdminOrderSchema }),
  deliver: (id, body) =>
    apiRequest(paths.pharmacyOrderDeliver(id), { method: 'POST', body, schema: PharmacyAdminOrderSchema }),
  fail: (id, reason) =>
    apiRequest(paths.pharmacyOrderFail(id), {
      method: 'POST',
      body: FailPharmacyDeliveryRequestSchema.parse({ reason }),
      schema: PharmacyAssignmentBatchSchema,
    }),
};

export function getMyDeliveriesClient(): MyDeliveriesClient {
  return realMyDeliveriesClient;
}
