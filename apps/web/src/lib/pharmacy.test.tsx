import { PHARMACY_CART_LINE_QTY_MAX } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { mockPharmacyProduct, resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import en from '@/i18n/messages/en';
import hi from '@/i18n/messages/hi';
import { env } from '@/lib/env';
import { requestOtp, verifyOtp } from './api/auth';
import { ApiError } from './api/errors';
import * as api from './api/pharmacy';
import {
  cartConflictOf,
  isDifferentShopConflict,
  useAddPharmacyCartItem,
  usePharmacyCart,
  usePharmacyProducts,
  usePharmacyShops,
  useRemovePharmacyCartItem,
  useUpdatePharmacyCartItem,
} from './pharmacy';

vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const flag = env as { pharmacyEnabled: boolean };
const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  flag.pharmacyEnabled = true;
  resetMockDb();
  resetPharmacyMock();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function signIn(phone = '+919876543210') {
  await requestOtp(phone);
  await verifyOtp({ phone, code: '123456' });
}

const SHOP_A = 'sharma-medical-store';
const SHOP_B = 'city-care-pharmacy';

async function productByName(shop: string, name: string) {
  const page = await api.listPharmacyProducts(shop, { limit: 50 });
  const found = page.items.find((p) => p.name === name);
  if (!found) throw new Error(`mock has no ${name} in ${shop}`);
  return found;
}

async function errorOf(promise: Promise<unknown>): Promise<ApiError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

describe('shops', () => {
  it('lists three shops in Bareilly, nearest first when a place is given', async () => {
    const all = await api.listPharmacies({ city: 'Bareilly' });
    expect(all.items.map((s) => s.slug).sort()).toEqual([SHOP_A, SHOP_B, 'gupta-dawakhana'].sort());
    const near = await api.listPharmacies({ near: '28.3670,79.4304' });
    expect(near.items[0]!.slug).toBe(SHOP_A);
    const distances = near.items.map((s) => s.distanceKm ?? 0);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
  });
  it('has no way to order by anything but distance: an unknown key is refused', async () => {
    const err = await errorOf(
      api.listPharmacies({ sort: 'fee' } as unknown as Parameters<typeof api.listPharmacies>[0]),
    );
    expect(err.code).toBe('VALIDATION_FAILED');
  });
  it('filters by open now and tells if a shop delivers to a PIN code', async () => {
    const open = await api.listPharmacies({ openNow: 'true' });
    expect(open.items.every((s) => s.open)).toBe(true);
    expect(open.items).toHaveLength(2);
    const pin = await api.listPharmacies({ pincode: '243005' });
    expect(pin.items.find((s) => s.slug === SHOP_A)!.deliversToYou).toBe(true);
    expect(pin.items.find((s) => s.slug === SHOP_B)!.deliversToYou).toBe(false);
  });
  it('searches by shop name or by a product it sells', async () => {
    expect((await api.listPharmacies({ q: 'Gupta' })).items).toHaveLength(1);
    expect((await api.listPharmacies({ q: 'Calpol' })).items).toHaveLength(3);
  });
  it('pages the shop list with a cursor', async () => {
    const first = await api.listPharmacies({ limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await api.listPharmacies({ limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
  it('gives a shop page, or null for an unknown one', async () => {
    const shop = await api.getPharmacy(SHOP_A);
    expect(shop?.drugLicenceNumber).toMatch(/UP\/BRL/);
    expect(shop!.categories.length).toBeGreaterThan(3);
    expect(await api.getPharmacy('no-such-shop')).toBeNull();
  });
});

describe('products', () => {
  it('has about a dozen products per shop, with an Rx item and an out-of-stock item', async () => {
    const page = await api.listPharmacyProducts(SHOP_A, { limit: 50 });
    expect(page.total).toBe(12);
    const rx = page.items.find((p) => p.prescriptionRequired)!;
    expect(rx.canAddToCart).toBe(false);
    const out = page.items.find((p) => p.stockStatus === 'out')!;
    expect(out.canAddToCart).toBe(false);
    expect(page.items.some((p) => p.stockStatus === 'low')).toBe(true);
    for (const p of page.items) expect(p.pricePaise).toBeLessThanOrEqual(p.mrpPaise);
  });
  it('filters by category, text and in-stock, ordered by name', async () => {
    const pain = await api.listPharmacyProducts(SHOP_A, { category: 'pain-relief', limit: 50 });
    expect(pain.items.length).toBeGreaterThan(1);
    const names = pain.items.map((p) => p.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect((await api.listPharmacyProducts(SHOP_A, { q: 'calpol' })).total).toBe(1);
    const stocked = await api.listPharmacyProducts(SHOP_A, { inStock: 'true', limit: 50 });
    expect(stocked.items.every((p) => p.stockStatus !== 'out')).toBe(true);
  });
  it('pages with a cursor and a total', async () => {
    const first = await api.listPharmacyProducts(SHOP_A, { limit: 5 });
    expect(first.items).toHaveLength(5);
    expect(first.total).toBe(12);
    const second = await api.listPharmacyProducts(SHOP_A, { limit: 5, cursor: first.nextCursor! });
    const third = await api.listPharmacyProducts(SHOP_A, { limit: 5, cursor: second.nextCursor! });
    expect(third.items).toHaveLength(2);
    expect(third.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items, ...third.items].map((p) => p.id);
    expect(new Set(ids).size).toBe(12);
  });
  it('never returns a hidden product, in the list or as a detail', async () => {
    const p = await productByName(SHOP_A, 'Cetirizine 10 mg');
    mockPharmacyProduct(p.id)!.active = false;
    expect((await api.listPharmacyProducts(SHOP_A, { limit: 50 })).total).toBe(11);
    expect(await api.getPharmacyProduct(p.id)).toBeNull();
  });
  it('gives a product with its shop', async () => {
    const p = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const detail = await api.getPharmacyProduct(p.id);
    expect(detail?.shop.slug).toBe(SHOP_A);
    expect(detail?.discountPercent).toBe(10);
  });
});

describe('cart rules', () => {
  it('needs a signed-in patient', async () => {
    expect((await errorOf(api.getPharmacyCart())).code).toBe('UNAUTHENTICATED');
  });
  it('starts empty, then adds, adds to the quantity and prices with the shared bill rules', async () => {
    await signIn();
    const empty = await api.getPharmacyCart();
    expect(empty).toMatchObject({ shop: null, itemCount: 0, canCheckout: false });
    const para = await productByName(SHOP_A, 'Paracetamol 500 mg');
    await api.addPharmacyCartItem({ productId: para.id, qty: 2 });
    const cart = await api.addPharmacyCartItem({ productId: para.id, qty: 3 });
    expect(cart.shop?.slug).toBe(SHOP_A);
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]).toMatchObject({
      qty: 5,
      pricePaise: 2700,
      linePaise: 13500,
      issue: null,
    });
    // Items 13500 is under the shop minimum of 15000, so checkout is blocked.
    expect(cart.bill).toMatchObject({
      itemsPaise: 13500,
      deliveryFeePaise: 2000,
      totalPaise: 15500,
    });
    expect(cart.bill.amountToMinimumPaise).toBe(1500);
    expect(cart.blockers).toEqual(['below_minimum']);
    expect(cart.canCheckout).toBe(false);
    const more = await api.updatePharmacyCartItem(para.id, { qty: 8 });
    expect(more.bill.itemsPaise).toBe(21600);
    expect(more.canCheckout).toBe(true);
    expect(more.itemCount).toBe(8);
  });
  it('gives free delivery above the shop threshold', async () => {
    await signIn();
    const strips = await productByName(SHOP_A, 'Glucose test strips');
    const cart = await api.addPharmacyCartItem({ productId: strips.id, qty: 1 });
    expect(cart.bill.itemsPaise).toBe(88200);
    expect(cart.bill).toMatchObject({ deliveryFeePaise: 0, freeDeliveryApplied: true });
    const pickup = await api.getPharmacyCart('pickup');
    expect(pickup.bill.deliveryFeePaise).toBe(0);
  });
  it('refuses a prescription item and an out-of-stock item', async () => {
    await signIn();
    const rx = await productByName(SHOP_A, 'Amoxicillin 500 mg');
    const out = await productByName(SHOP_A, 'Vitamin C 500 mg');
    const rxErr = await errorOf(api.addPharmacyCartItem({ productId: rx.id }));
    expect(rxErr.code).toBe('CONFLICT');
    expect(cartConflictOf(rxErr)?.reason).toBe('prescription_required');
    const outErr = await errorOf(api.addPharmacyCartItem({ productId: out.id }));
    expect(cartConflictOf(outErr)?.reason).toBe('unavailable');
    expect((await api.getPharmacyCart()).itemCount).toBe(0);
  });
  it('limits a line to the stock and tells how many more can be added', async () => {
    await signIn();
    const ibu = await productByName(SHOP_A, 'Ibuprofen 400 mg'); // 3 + 0 in stock for shop A
    expect(ibu.maxQuantity).toBe(3);
    await api.addPharmacyCartItem({ productId: ibu.id, qty: 2 });
    const err = await errorOf(api.addPharmacyCartItem({ productId: ibu.id, qty: 2 }));
    expect(cartConflictOf(err)).toMatchObject({ reason: 'not_enough_stock', availableQty: 1 });
    const patchErr = await errorOf(api.updatePharmacyCartItem(ibu.id, { qty: 5 }));
    expect(cartConflictOf(patchErr)?.reason).toBe('not_enough_stock');
    const para = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const cap = await errorOf(
      api
        .addPharmacyCartItem({ productId: para.id, qty: PHARMACY_CART_LINE_QTY_MAX })
        .then(() => api.addPharmacyCartItem({ productId: para.id, qty: 1 })),
    );
    expect(cartConflictOf(cap)).toMatchObject({ reason: 'not_enough_stock', availableQty: 0 });
  });
  it('holds one shop: another shop is a different_shop conflict, replace empties the old cart', async () => {
    await signIn();
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const b = await productByName(SHOP_B, 'Cough syrup');
    await api.addPharmacyCartItem({ productId: a.id, qty: 2 });
    const err = await errorOf(api.addPharmacyCartItem({ productId: b.id }));
    expect(isDifferentShopConflict(err)).toBe(true);
    expect(cartConflictOf(err)).toMatchObject({
      currentShop: { slug: SHOP_A },
      requestedShop: { slug: SHOP_B },
      currentItemCount: 1,
    });
    expect((await api.getPharmacyCart()).shop?.slug).toBe(SHOP_A);
    const replaced = await api.addPharmacyCartItem({ productId: b.id, replace: true });
    expect(replaced.shop?.slug).toBe(SHOP_B);
    expect(replaced.lines.map((l) => l.productId)).toEqual([b.id]);
  });
  it('re-prices on read and marks lines that stopped being available, leaving them out of the bill', async () => {
    await signIn();
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const s = await productByName(SHOP_A, 'Cough syrup');
    await api.addPharmacyCartItem({ productId: a.id, qty: 3 });
    await api.addPharmacyCartItem({ productId: s.id, qty: 1 });
    mockPharmacyProduct(a.id)!.pricePaise = 2000;
    mockPharmacyProduct(s.id)!.stockNow = 0;
    const cart = await api.getPharmacyCart();
    expect(cart.lines.find((l) => l.productId === a.id)).toMatchObject({
      pricePaise: 2000,
      linePaise: 6000,
    });
    expect(cart.lines.find((l) => l.productId === s.id)).toMatchObject({
      issue: 'out_of_stock',
      availableQty: 0,
    });
    expect(cart.bill.itemsPaise).toBe(6000);
    expect(cart.blockers).toContain('unavailable_items');
    expect(cart.canCheckout).toBe(false);
  });
  it('blocks checkout for a closed shop and for delivery from a shop that does not deliver', async () => {
    await signIn();
    const g = await productByName('gupta-dawakhana', 'Paracetamol 500 mg');
    const cart = await api.addPharmacyCartItem({ productId: g.id, qty: 1 });
    expect(cart.blockers).toEqual(expect.arrayContaining(['shop_closed', 'delivery_off']));
    const pickup = await api.getPharmacyCart('pickup');
    expect(pickup.blockers).not.toContain('delivery_off');
  });
  it('removes a line, clears the cart, and replaces it with a put', async () => {
    await signIn();
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const c = await productByName(SHOP_A, 'Cetirizine 10 mg');
    await api.addPharmacyCartItem({ productId: a.id });
    await api.addPharmacyCartItem({ productId: c.id });
    expect((await api.removePharmacyCartItem(a.id)).lines).toHaveLength(1);
    expect((await api.removePharmacyCartItem(a.id)).lines).toHaveLength(1); // repeat is fine
    const put = await api.putPharmacyCart({
      shopSlug: SHOP_A,
      items: [{ productId: a.id, qty: 4 }],
    });
    expect(put.lines.map((l) => [l.productId, l.qty])).toEqual([[a.id, 4]]);
    const cleared = await api.clearPharmacyCart();
    expect(cleared).toMatchObject({ shop: null, itemCount: 0 });
    expect((await api.clearPharmacyCart()).itemCount).toBe(0);
  });
  it("keeps each patient's cart to themselves", async () => {
    await signIn('+919876543210');
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    await api.addPharmacyCartItem({ productId: a.id });
    resetMockDb();
    await signIn('+919123456780');
    expect((await api.getPharmacyCart()).itemCount).toBe(0);
  });
});

describe('mock cart storage', () => {
  it('keeps the cart in localStorage so it survives a page reload', async () => {
    await signIn();
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    await api.addPharmacyCartItem({ productId: a.id, qty: 2 });
    const stored = JSON.parse(localStorage.getItem('doqto_mock_pharmacy_carts') ?? '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0][1]).toMatchObject({ shopSlug: SHOP_A, items: [{ productId: a.id, qty: 2 }] });
    resetPharmacyMock();
    expect(JSON.parse(localStorage.getItem('doqto_mock_pharmacy_carts') ?? '[]')).toHaveLength(0);
  });
});

describe('when the pharmacy flag is off', () => {
  it('answers like a missing route', async () => {
    flag.pharmacyEnabled = false;
    expect((await errorOf(api.listPharmacies({}))).code).toBe('NOT_FOUND');
    expect(await api.getPharmacy(SHOP_A)).toBeNull();
    await signIn();
    expect((await errorOf(api.getPharmacyCart())).code).toBe('NOT_FOUND');
  });
});

describe('hooks', () => {
  const wrapper = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return {
      qc,
      Wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    };
  };

  it('pages the shop products with fetchNextPage', async () => {
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => usePharmacyProducts(SHOP_A, { limit: 5 }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
  });

  it('pages the shop list', async () => {
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => usePharmacyShops({ limit: 2 }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data?.pages[0]?.items).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(true);
  });

  it('does not ask the API at all while the flag is off', async () => {
    flag.pharmacyEnabled = false;
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => usePharmacyShops({}), { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.data).toBeUndefined();
    const add = renderHook(() => useAddPharmacyCartItem(), { wrapper: Wrapper });
    await act(async () => {
      await add.result.current.mutateAsync({ productId: 'a'.repeat(24) }).catch(() => {});
    });
    await waitFor(() => expect(add.result.current.error?.message).toBe('Pharmacy is not enabled'));
  });

  it('adds, updates and removes through the cache, and surfaces different_shop so a retry can replace', async () => {
    await signIn();
    const a = await productByName(SHOP_A, 'Paracetamol 500 mg');
    const b = await productByName(SHOP_B, 'Cough syrup');
    const { Wrapper } = wrapper();
    const { result } = renderHook(
      () => ({
        cart: usePharmacyCart(true),
        add: useAddPharmacyCartItem(),
        update: useUpdatePharmacyCartItem(),
        remove: useRemovePharmacyCartItem(),
      }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.cart.data?.itemCount).toBe(0));

    await act(async () => {
      await result.current.add.mutateAsync({ productId: a.id, qty: 2 });
    });
    await waitFor(() => expect(result.current.cart.data?.itemCount).toBe(2));

    await act(async () => {
      await result.current.update.mutateAsync({ productId: a.id, qty: 4 });
    });
    await waitFor(() => expect(result.current.cart.data?.itemCount).toBe(4));

    await act(async () => {
      await result.current.add.mutateAsync({ productId: b.id }).catch(() => {});
    });
    await waitFor(() => expect(isDifferentShopConflict(result.current.add.error)).toBe(true));
    expect(result.current.cart.data?.shop?.slug).toBe(SHOP_A);

    await act(async () => {
      await result.current.add.mutateAsync({ productId: b.id, replace: true });
    });
    await waitFor(() => expect(result.current.cart.data?.shop?.slug).toBe(SHOP_B));

    await act(async () => {
      await result.current.remove.mutateAsync(b.id);
    });
    await waitFor(() => expect(result.current.cart.data?.itemCount).toBe(0));
  });
});

describe('messages', () => {
  it('Hindi has every pharmacy key with the same placeholders', () => {
    const flat = (o: object, prefix = ''): Record<string, string> =>
      Object.entries(o).reduce<Record<string, string>>((acc, [k, v]) => {
        if (typeof v === 'string') acc[prefix + k] = v;
        else Object.assign(acc, flat(v as object, `${prefix}${k}.`));
        return acc;
      }, {});
    const e = flat(en.pharmacy);
    const h = flat(hi.pharmacy);
    expect(Object.keys(h).sort()).toEqual(Object.keys(e).sort());
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of Object.keys(e)) expect(ph(h[k]!)).toEqual(ph(e[k]!));
  });
  it('says the Rx notice the way ADR 0011 does', () => {
    expect(en.pharmacy.product.rxNotice).toBe('Prescription needed: not available online yet.');
  });
});
