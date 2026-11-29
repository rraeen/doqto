import { z } from 'zod';
import {
  ENDPOINTS,
  PharmacyShopSchema,
  type PharmacyShop,
  type PutPharmacyShopRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';
import { mockGetShop, mockPutShop, mockSetOpen } from './pharmacy-shop-mock';

/**
 * The pharmacy shop client (PH-18). It talks to an in-memory mock until the real routes (PH-13)
 * are merged: set `NEXT_PUBLIC_PHARMACY_API=true` to use the API. Both return the same shapes.
 */
const useRealApi = process.env.NEXT_PUBLIC_PHARMACY_API === 'true';

const shopRoutes = ENDPOINTS.consolePharmacy;

export const pharmacyShopKey = (unitId: string) => ['console', 'pharmacy', 'shop', unitId] as const;

export const getPharmacyShop = (unitId: string): Promise<PharmacyShop> =>
  useRealApi
    ? apiRequest(shopRoutes.shop(unitId), { schema: PharmacyShopSchema })
    : mockGetShop(unitId);

export const putPharmacyShop = (
  unitId: string,
  body: PutPharmacyShopRequest,
): Promise<PharmacyShop> =>
  useRealApi
    ? apiRequest(shopRoutes.shop(unitId), { method: 'PUT', body, schema: PharmacyShopSchema })
    : mockPutShop(unitId, body);

/** Demo mode only: demo categories, products and stock, and a shop ready to order from. */
export const seedPharmacyStock = (unitId: string) =>
  apiRequest(shopRoutes.seedStock(unitId), {
    method: 'POST',
    schema: z.object({ categories: z.number(), products: z.number() }),
  });

export const setPharmacyOpen = (unitId: string, isOpen: boolean): Promise<PharmacyShop> =>
  useRealApi
    ? apiRequest(shopRoutes.shopOpen(unitId), {
        method: 'PUT',
        body: { isOpen },
        schema: PharmacyShopSchema,
      })
    : mockSetOpen(unitId, isOpen);
