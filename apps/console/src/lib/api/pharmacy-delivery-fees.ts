import {
  DEFAULT_PHARMACY_DELIVERY_SLABS,
  ENDPOINTS,
  PharmacyDeliveryFeesSchema,
  SetPharmacyDeliveryFeesRequestSchema,
  type PharmacyDeliveryFees,
  type PharmacyDeliveryFeeSlab,
} from '@doqto/shared';
import { apiRequest } from '../api';

/** The platform delivery fee by distance (PH-100, admin). Real and mock both implement it. */
export interface PharmacyDeliveryFeesClient {
  get(): Promise<PharmacyDeliveryFees>;
  save(slabs: PharmacyDeliveryFeeSlab[], reason: string): Promise<PharmacyDeliveryFees>;
}

export const pharmacyDeliveryFeesKey = ['console', 'admin', 'pharmacy-delivery-fees'] as const;

export const realPharmacyDeliveryFeesClient: PharmacyDeliveryFeesClient = {
  get: () =>
    apiRequest(ENDPOINTS.platform.pharmacyDeliveryFees, { schema: PharmacyDeliveryFeesSchema }),
  save: (slabs, reason) =>
    apiRequest(ENDPOINTS.platform.pharmacyDeliveryFees, {
      method: 'PUT',
      body: { slabs, reason },
      schema: PharmacyDeliveryFeesSchema,
    }),
};

/** In memory: starts with the same single default slab the server uses. */
export function createMockPharmacyDeliveryFeesClient(
  options: { delayMs?: number; slabs?: PharmacyDeliveryFeeSlab[] } = {},
): PharmacyDeliveryFeesClient {
  const delay = options.delayMs ?? 200;
  let state: PharmacyDeliveryFees = {
    slabs: options.slabs ?? DEFAULT_PHARMACY_DELIVERY_SLABS.map((s) => ({ ...s })),
    updatedAt: null,
    updatedBy: null,
  };
  const wait = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  return {
    async get() {
      await wait();
      return structuredClone(state);
    },
    async save(slabs, reason) {
      await wait();
      const parsed = SetPharmacyDeliveryFeesRequestSchema.parse({ slabs, reason });
      state = {
        slabs: parsed.slabs,
        updatedAt: new Date().toISOString(),
        updatedBy: 'Doqto admin',
      };
      return structuredClone(state);
    },
  };
}

let mock: PharmacyDeliveryFeesClient | undefined;

/** Mock until the API is in use: set `NEXT_PUBLIC_PHARMACY_DELIVERY_FEES_API=real`. */
export function getPharmacyDeliveryFeesClient(): PharmacyDeliveryFeesClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_DELIVERY_FEES_API === 'real') {
    return realPharmacyDeliveryFeesClient;
  }
  mock ??= createMockPharmacyDeliveryFeesClient();
  return mock;
}
