'use client';

import {
  PharmacyCartConflictDetailsSchema,
  type AddPharmacyCartItemRequest,
  type PharmacyCart,
  type PharmacyCartConflictDetails,
  type PharmacyProductsQuery,
  type PharmacySearchQuery,
  type PutPharmacyCartRequest,
  type UpdatePharmacyCartItemRequest,
} from '@doqto/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { pharmacyApi } from './api/lazy';
import { isApiError } from './api/errors';
import { env } from './env';

/**
 * Pharmacy data for the patient app (PH-34). Everything is inert while `PHARMACY_ENABLED` is off:
 * queries do not run and mutations refuse, so nothing reaches the API from a live build. Screens
 * (PH-35 to PH-37) are built on these hooks; totals always come from the server.
 */

const enabledFlag = () => env.pharmacyEnabled;

// ---- Query keys ----------------------------------------------------------------------------

export const pharmacyShopsKey = (query: PharmacySearchQuery) =>
  ['pharmacy', 'shops', query] as const;
export const pharmacyShopKey = (slug: string) => ['pharmacy', 'shop', slug] as const;
export const pharmacyProductsKey = (slug: string, query: PharmacyProductsQuery) =>
  ['pharmacy', 'products', slug, query] as const;
export const pharmacyProductKey = (id: string) => ['pharmacy', 'product', id] as const;
/** Prefix of every cart read, so one call refreshes delivery and pickup views. */
export const pharmacyCartRootKey = ['pharmacy', 'cart'] as const;
export const pharmacyCartKey = (fulfilment: 'delivery' | 'pickup', addressId?: string) =>
  (addressId
    ? [...pharmacyCartRootKey, fulfilment, addressId]
    : [...pharmacyCartRootKey, fulfilment]) as readonly string[];

// ---- Shops and products (public) -----------------------------------------------------------

/** Nearby shops, nearest first, with cursor paging: `fetchNextPage` / `hasNextPage`. */
export function usePharmacyShops(query: Omit<PharmacySearchQuery, 'cursor'>) {
  return useInfiniteQuery({
    queryKey: pharmacyShopsKey(query),
    queryFn: ({ pageParam, signal }) =>
      pharmacyApi.listPharmacies({ ...query, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabledFlag(),
    staleTime: 60_000,
  });
}

/** One shop page; data is `null` when there is no such shop. */
export function usePharmacyShop(slug: string) {
  return useQuery({
    queryKey: pharmacyShopKey(slug),
    queryFn: ({ signal }) => pharmacyApi.getPharmacy(slug, signal),
    enabled: enabledFlag() && Boolean(slug),
    staleTime: 60_000,
  });
}

/** A shop's products (category, search, in stock only), with cursor paging. */
export function usePharmacyProducts(slug: string, query: Omit<PharmacyProductsQuery, 'cursor'>) {
  return useInfiniteQuery({
    queryKey: pharmacyProductsKey(slug, query),
    queryFn: ({ pageParam, signal }) =>
      pharmacyApi.listPharmacyProducts(slug, { ...query, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabledFlag() && Boolean(slug),
    staleTime: 30_000,
  });
}

/** One product; data is `null` when it is hidden or gone. */
export function usePharmacyProduct(id: string) {
  return useQuery({
    queryKey: pharmacyProductKey(id),
    queryFn: ({ signal }) => pharmacyApi.getPharmacyProduct(id, signal),
    enabled: enabledFlag() && Boolean(id),
    staleTime: 30_000,
  });
}

// ---- Cart ----------------------------------------------------------------------------------

/**
 * The patient's cart, re-priced by the server on every read. Pass `enabled` as "signed in".
 * Refreshes when the tab regains focus, so a price or stock change shows up before checkout.
 */
export function usePharmacyCart(
  enabled: boolean,
  fulfilment: 'delivery' | 'pickup' = 'delivery',
  /** PH-100: price the delivery by distance to this saved address. */
  addressId?: string,
) {
  return useQuery({
    queryKey: pharmacyCartKey(fulfilment, addressId),
    queryFn: ({ signal }) => pharmacyApi.getPharmacyCart(fulfilment, signal, addressId),
    enabled: enabledFlag() && enabled,
    staleTime: 0,
    // Choosing another address keeps the page up while the new fee loads.
    placeholderData: (previous) => previous,
  });
}

/** The number for the cart badge (0 when signed out, off or loading). */
export function usePharmacyCartCount(enabled: boolean): number {
  return usePharmacyCart(enabled).data?.itemCount ?? 0;
}

function refreshCart(qc: QueryClient, cart: PharmacyCart) {
  // The answer is the delivery view: keep it, and re-read any other view (pickup).
  qc.setQueryData(pharmacyCartKey('delivery'), cart);
  void qc.invalidateQueries({ queryKey: pharmacyCartRootKey });
}

/** Mutations refuse while the pharmacy is switched off, so nothing reaches the API. */
function assertEnabled() {
  if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
}

/**
 * Adds a product (adds to the quantity if it is there). If the cart holds another shop the error
 * is a `different_shop` conflict: read it with `cartConflictOf(error)`, ask "replace your cart?",
 * then call `mutate({ ...same, replace: true })`.
 */
export function useAddPharmacyCartItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: AddPharmacyCartItemRequest) => {
      assertEnabled();
      return pharmacyApi.addPharmacyCartItem(body);
    },
    onSuccess: (cart) => refreshCart(qc, cart),
  });
}

/** Sets a line's quantity. */
export function useUpdatePharmacyCartItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { productId: string } & UpdatePharmacyCartItemRequest) => {
      assertEnabled();
      return pharmacyApi.updatePharmacyCartItem(v.productId, { qty: v.qty });
    },
    onSuccess: (cart) => refreshCart(qc, cart),
  });
}

/** Removes a line (an unknown line is not an error). */
export function useRemovePharmacyCartItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (productId: string) => {
      assertEnabled();
      return pharmacyApi.removePharmacyCartItem(productId);
    },
    onSuccess: (cart) => refreshCart(qc, cart),
  });
}

/** Empties the cart. */
export function useClearPharmacyCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      assertEnabled();
      return pharmacyApi.clearPharmacyCart();
    },
    onSuccess: (cart) => refreshCart(qc, cart),
  });
}

/** Replaces the whole cart ("order again"). Same conflict handling as adding. */
export function usePutPharmacyCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: PutPharmacyCartRequest) => {
      assertEnabled();
      return pharmacyApi.putPharmacyCart(body);
    },
    onSuccess: (cart) => refreshCart(qc, cart),
  });
}

// ---- Conflicts -----------------------------------------------------------------------------

/**
 * The details of a cart `CONFLICT` (`different_shop`, `prescription_required`,
 * `not_enough_stock`, `unavailable`, `shop_unavailable`), or `null` for any other error.
 */
export function cartConflictOf(error: unknown): PharmacyCartConflictDetails | null {
  if (!isApiError(error, 'CONFLICT')) return null;
  const parsed = PharmacyCartConflictDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data : null;
}

/** True when the only thing in the way is another shop's cart, so asking to replace makes sense. */
export const isDifferentShopConflict = (error: unknown): boolean =>
  cartConflictOf(error)?.reason === 'different_shop';
