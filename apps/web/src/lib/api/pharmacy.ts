import {
  ENDPOINTS,
  PharmacyAddressListSchema,
  PharmacyAddressSchema,
  PharmacyCartSchema,
  PharmacyProductCardPageSchema,
  PharmacyProductDetailSchema,
  PharmacyShopPageListSchema,
  PharmacyShopPageSchema,
  type AddPharmacyCartItemRequest,
  type CreatePharmacyAddressRequest,
  type PharmacyAddress,
  type PharmacyAddressList,
  type UpdatePharmacyAddressRequest,
  type PharmacyCart,
  type PharmacyProductCardPage,
  type PharmacyProductDetail,
  type PharmacyProductsQuery,
  type PharmacyShopList,
  type PharmacyShopPage,
  type PharmacySearchQuery,
  type PutPharmacyCartRequest,
  type UpdatePharmacyCartItemRequest,
} from '@doqto/shared';
import { z } from 'zod';
import { apiRequest } from './client';
import { isApiError } from './errors';

/**
 * Pharmacy: shops, products and the patient's cart (contract 6.24.0). Shop and product reads are
 * public; the cart needs a signed-in patient. Totals always come from the server.
 */

/** Drops empty values and turns the rest into what the URL needs (the schemas coerce them back). */
function toQuery(query: object): Record<string, string | number | boolean | undefined> {
  return Object.fromEntries(
    Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, typeof v === 'number' || typeof v === 'boolean' ? v : String(v)]),
  );
}

export function listPharmacies(
  query: PharmacySearchQuery,
  signal?: AbortSignal,
): Promise<PharmacyShopList> {
  return apiRequest(ENDPOINTS.pharmacies.list, {
    query: toQuery(query),
    schema: PharmacyShopPageListSchema,
    signal,
  });
}

/** One shop page, `null` when there is none (unknown or not published). */
export async function getPharmacy(
  slug: string,
  signal?: AbortSignal,
): Promise<PharmacyShopPage | null> {
  try {
    return await apiRequest(ENDPOINTS.pharmacies.one(slug), {
      schema: PharmacyShopPageSchema,
      signal,
    });
  } catch (err) {
    if (isApiError(err, 'NOT_FOUND')) return null;
    throw err;
  }
}

export function listPharmacyProducts(
  slug: string,
  query: PharmacyProductsQuery,
  signal?: AbortSignal,
): Promise<PharmacyProductCardPage> {
  return apiRequest(ENDPOINTS.pharmacies.products(slug), {
    query: toQuery(query),
    schema: PharmacyProductCardPageSchema,
    signal,
  });
}

/** One product with its shop, `null` when there is none (hidden, removed or unpublished shop). */
export async function getPharmacyProduct(
  id: string,
  signal?: AbortSignal,
): Promise<PharmacyProductDetail | null> {
  try {
    return await apiRequest(ENDPOINTS.pharmacyProduct(id), {
      schema: PharmacyProductDetailSchema,
      signal,
    });
  } catch (err) {
    if (isApiError(err, 'NOT_FOUND')) return null;
    throw err;
  }
}

// ---- Cart ----------------------------------------------------------------------------------

export function getPharmacyCart(
  fulfilment: 'delivery' | 'pickup' = 'delivery',
  signal?: AbortSignal,
  /** PH-100: a saved address; the server prices the delivery by distance to it. */
  addressId?: string,
): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCart, {
    query: addressId ? { fulfilment, addressId } : { fulfilment },
    schema: PharmacyCartSchema,
    signal,
  });
}

export function addPharmacyCartItem(body: AddPharmacyCartItemRequest): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCartItems, {
    method: 'POST',
    body,
    schema: PharmacyCartSchema,
  });
}

export function updatePharmacyCartItem(
  productId: string,
  body: UpdatePharmacyCartItemRequest,
): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCartItem(productId), {
    method: 'PATCH',
    body,
    schema: PharmacyCartSchema,
  });
}

export function removePharmacyCartItem(productId: string): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCartItem(productId), {
    method: 'DELETE',
    schema: PharmacyCartSchema,
  });
}

/** Replaces the whole cart ("order again"). */
export function putPharmacyCart(body: PutPharmacyCartRequest): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCart, { method: 'PUT', body, schema: PharmacyCartSchema });
}

/** Empties the cart. Safe to repeat. */
export function clearPharmacyCart(): Promise<PharmacyCart> {
  return apiRequest(ENDPOINTS.myPharmacyCart, { method: 'DELETE', schema: PharmacyCartSchema });
}

// ---- Address book (`/me/addresses`, contract 6.27.0) -------------------------------------------

const NoContent = z.undefined();

/** The patient's saved delivery addresses, default first. */
export function listMyAddresses(signal?: AbortSignal): Promise<PharmacyAddressList> {
  return apiRequest(ENDPOINTS.myAddresses, { schema: PharmacyAddressListSchema, signal });
}

export function createMyAddress(body: CreatePharmacyAddressRequest): Promise<PharmacyAddress> {
  return apiRequest(ENDPOINTS.myAddresses, {
    method: 'POST',
    body,
    schema: PharmacyAddressSchema,
  });
}

export function updateMyAddress(
  id: string,
  body: UpdatePharmacyAddressRequest,
): Promise<PharmacyAddress> {
  return apiRequest(ENDPOINTS.myAddress(id), {
    method: 'PATCH',
    body,
    schema: PharmacyAddressSchema,
  });
}

/** Deletes an address. If it was the default, the newest other one becomes the default. */
export function deleteMyAddress(id: string): Promise<void> {
  return apiRequest(ENDPOINTS.myAddress(id), { method: 'DELETE', schema: NoContent });
}
