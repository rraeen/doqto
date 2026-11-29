import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import { renderWithProviders } from '@/test/render';
import { CartPage } from './cart-page';
import { PharmacyHome } from './pharmacy-home';
import { formatPharmacyMoney } from './pharmacy-shared';
import { ProductPage } from './product-page';
import { ShopPage } from './shop-page';
import * as api from '@/lib/api/pharmacy';

// These render whole screens against the mock API; give them room when the machine is busy.
vi.setConfig({ testTimeout: 20_000 });

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  resetPharmacyMock();
  push.mockClear();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function signIn() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
}

describe('money', () => {
  it('always shows two decimals when there are paise, and none for whole rupees', () => {
    expect(formatPharmacyMoney(2520, 'en')).toBe('₹25.20');
    expect(formatPharmacyMoney(13950, 'en')).toBe('₹139.50');
    expect(formatPharmacyMoney(2700, 'en')).toBe('₹27');
    expect(formatPharmacyMoney(10_000_000, 'en')).toBe('₹1,00,000');
  });
});

describe('pharmacy home', () => {
  it('lists nearby shops with open and closed, delivery and the cart link', async () => {
    renderWithProviders(<PharmacyHome />);
    expect(await screen.findByText('Sharma Medical Store')).toBeTruthy();
    expect(screen.getByText('City Care Pharmacy')).toBeTruthy();
    expect(screen.getByText('Gupta Dawakhana')).toBeTruthy();
    expect(screen.getAllByText('Closed')).toHaveLength(1);
    expect(screen.getByText(/Free delivery above ₹400/)).toBeTruthy();
    expect(screen.getByText('Pickup only')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cart' }).getAttribute('href')).toBe('/pharmacy/cart');
    expect(screen.getByText('Pain relief')).toBeTruthy(); // a category tile
  });

  it('narrows the list when searching', async () => {
    renderWithProviders(<PharmacyHome />);
    await screen.findByText('Sharma Medical Store');
    fireEvent.change(screen.getByLabelText('Search medicines, brands or pharmacies'), {
      target: { value: 'Gupta' },
    });
    expect(await screen.findByText('Gupta Dawakhana')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Sharma Medical Store')).toBeNull());
  });

  it('says so when nothing matches', async () => {
    renderWithProviders(<PharmacyHome />);
    await screen.findByText('Sharma Medical Store');
    fireEvent.change(screen.getByLabelText('Search medicines, brands or pharmacies'), {
      target: { value: 'zzzzzz' },
    });
    expect(await screen.findByText('No pharmacies found near you yet.')).toBeTruthy();
  });
});

describe('shop page', () => {
  it('shows products; a prescription item has the notice and no add button; out of stock is disabled', async () => {
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    expect(await screen.findByText('Paracetamol 500 mg')).toBeTruthy();
    const rxCard = screen.getByText('Amoxicillin 500 mg').closest('li')!;
    expect(within(rxCard).getByText('Prescription needed: not available online yet.')).toBeTruthy();
    expect(within(rxCard).queryByRole('button')).toBeNull();
    const outCard = screen.getByText('Vitamin C 500 mg').closest('li')!;
    expect((within(outCard).getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    expect(within(outCard).getByText('Out of stock')).toBeTruthy();
  });

  it('shows a clear page for an unknown shop', async () => {
    renderWithProviders(<ShopPage slug="nobody" />);
    expect(await screen.findByText('We could not find this pharmacy.')).toBeTruthy();
  });

  it('sends a signed-out visitor to sign in when they add', async () => {
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    await screen.findByText('Paracetamol 500 mg');
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /Add to cart/ })[0]).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart: Paracetamol 500 mg' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining('/login?next=')));
  });

  it('adds to the cart and updates the badge', async () => {
    await signIn();
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart: Paracetamol 500 mg' }));
    await waitFor(() => expect(screen.getByTestId('cart-count').textContent).toBe('1'));
    // Read as "Cart: 1 in cart", never "1 items".
    expect(screen.getByRole('link', { name: 'Cart: 1 in cart' })).toBeTruthy();
  });

  it('asks before replacing a cart that holds another shop, then replaces it', async () => {
    await signIn();
    const other = await api.listPharmacyProducts('city-care-pharmacy', { q: 'Cough' });
    await api.addPharmacyCartItem({ productId: other.items[0]!.id });
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart: Paracetamol 500 mg' }));
    expect(await screen.findByText('Replace your cart?')).toBeTruthy();
    expect(screen.getByText(/City Care Pharmacy/)).toBeTruthy();
    // No "1 items": the prompt names the shops, not a count.
    expect(
      screen.getByText(/already has items from Sharma|already has items from City/),
    ).toBeTruthy();
    expect(screen.queryByText(/ 1 items/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Replace cart' }));
    await waitFor(async () => {
      const cart = await api.getPharmacyCart();
      expect(cart.shop?.slug).toBe('sharma-medical-store');
    });
  });

  it('keeps the old cart when the person says keep', async () => {
    await signIn();
    const other = await api.listPharmacyProducts('city-care-pharmacy', { q: 'Cough' });
    await api.addPharmacyCartItem({ productId: other.items[0]!.id });
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart: Paracetamol 500 mg' }));
    await screen.findByText('Replace your cart?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Keep my cart' }).at(-1)!);
    await waitFor(() => expect(screen.queryByText('Replace your cart?')).toBeNull());
    expect((await api.getPharmacyCart()).shop?.slug).toBe('city-care-pharmacy');
  });
});

describe('product page', () => {
  it('explains a prescription product and offers no add button', async () => {
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Amoxicillin' });
    renderWithProviders(<ProductPage id={page.items[0]!.id} />);
    expect(await screen.findByText('Prescription needed: not available online yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });
});

describe('cart page', () => {
  it('asks a signed-out visitor to sign in', async () => {
    renderWithProviders(<CartPage />);
    expect(await screen.findByText('Sign in to use your cart.')).toBeTruthy();
  });

  it('shows the empty cart', async () => {
    await signIn();
    renderWithProviders(<CartPage />);
    expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
  });

  it('shows lines, changes the quantity, removes, and has a disabled checkout', async () => {
    await signIn();
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Paracetamol' });
    await api.addPharmacyCartItem({ productId: page.items[0]!.id, qty: 2 });
    renderWithProviders(<CartPage />);
    expect(await screen.findByText('Paracetamol 500 mg')).toBeTruthy();
    // 2 x Rs 27 = Rs 54, below the shop's Rs 150 minimum.
    expect(screen.getAllByText('₹54').length).toBeGreaterThan(0);
    expect(screen.getByText(/to reach the shop minimum of ₹150/)).toBeTruthy();
    const checkout = screen.getByRole('button', {
      name: 'Continue to checkout',
    }) as HTMLButtonElement;
    expect(checkout.disabled).toBe(true);
    expect(screen.queryByText(/Cash on delivery/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Quantity of Paracetamol 500 mg +' }));
    await waitFor(() => expect(screen.getAllByText('₹81').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole('button', { name: 'Remove Paracetamol 500 mg' }));
    expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
  });

  it('marks a line that went out of stock and blocks checkout', async () => {
    await signIn();
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Cough' });
    await api.addPharmacyCartItem({ productId: page.items[0]!.id });
    const { mockPharmacyProduct } = await import('@/mocks/handlers-pharmacy');
    mockPharmacyProduct(page.items[0]!.id)!.stockNow = 0;
    renderWithProviders(<CartPage />);
    expect(await screen.findByText('Out of stock')).toBeTruthy();
    expect(screen.getByText('Remove or change the items marked above.')).toBeTruthy();
  });
});
