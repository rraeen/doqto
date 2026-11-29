import {
  AdminPharmacyDetailSchema,
  AdminPharmacyListSchema,
  AdminPharmacyProductPageSchema,
  AdminPharmacyProductSchema,
  ENDPOINTS,
  HidePharmacyProductRequestSchema,
  type AdminPharmacyDetail,
  type AdminPharmacyList,
  type AdminPharmacyProduct,
  type AdminPharmacyProductPage,
  type UnitStatus,
} from '@doqto/shared';
import { apiRequest } from '../api';
import { MockPharmacyAdmin } from './pharmacy-admin-mock';

/**
 * What the admin pharmacy screens need from the server (PH-23). The mock below answers the same
 * shapes from memory; set `NEXT_PUBLIC_PHARMACY_API=true` to use the API.
 */
export interface PharmacyAdminClient {
  list(status: UnitStatus | 'all'): Promise<AdminPharmacyList>;
  get(unitId: string): Promise<AdminPharmacyDetail>;
  products(
    unitId: string,
    query: { q?: string; hidden?: boolean; cursor?: string | null },
  ): Promise<AdminPharmacyProductPage>;
  hide(unitId: string, productId: string, reason: string): Promise<AdminPharmacyProduct>;
  restore(unitId: string, productId: string): Promise<AdminPharmacyProduct>;
}

const paths = ENDPOINTS.platform;

export const pharmacyAdminKey = ['admin', 'pharmacies'] as const;

export const realPharmacyAdminClient: PharmacyAdminClient = {
  list: (status) =>
    apiRequest(paths.pharmacies, {
      query: status === 'all' ? undefined : { status },
      schema: AdminPharmacyListSchema,
    }),
  get: (unitId) => apiRequest(paths.pharmacy(unitId), { schema: AdminPharmacyDetailSchema }),
  products: (unitId, query) =>
    apiRequest(paths.pharmacyProducts(unitId), {
      query: {
        ...(query.q ? { q: query.q } : {}),
        ...(query.hidden ? { hidden: 'true' } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
      },
      schema: AdminPharmacyProductPageSchema,
    }),
  hide: (unitId, productId, reason) =>
    apiRequest(paths.pharmacyProductHide(unitId, productId), {
      method: 'POST',
      body: HidePharmacyProductRequestSchema.parse({ reason }),
      schema: AdminPharmacyProductSchema,
    }),
  restore: (unitId, productId) =>
    apiRequest(paths.pharmacyProductHide(unitId, productId), {
      method: 'DELETE',
      schema: AdminPharmacyProductSchema,
    }),
};

let mock: MockPharmacyAdmin | undefined;
const mockClient = (): PharmacyAdminClient => (mock ??= new MockPharmacyAdmin());

export const pharmacyAdminClient = (): PharmacyAdminClient =>
  process.env.NEXT_PUBLIC_PHARMACY_API === 'true' ? realPharmacyAdminClient : mockClient();
