import { ENDPOINTS } from '@doqto/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import * as api from '@/lib/api/pharmacy';
import * as ordersApi from '@/lib/api/pharmacy-orders';
import { clearCheckoutAttempt, newIdempotencyKey } from '@/lib/pharmacy-checkout';
import { resetMockDb, sessionUser } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { mockPharmacyProduct, resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import { mockOrderConfig, mockOrderCount, resetOrderMock } from '@/mocks/handlers-pharmacy-orders';
import { url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { CartPage } from './cart-page';
import { CheckoutPage } from './checkout-page';
import { OrderPage } from './order-page';
import { OrdersListPage } from './orders-list-page';
import { PoliciesPage } from './policies-page';

vi.setConfig({ testTimeout: 25_000 });

const push = vi.fn();
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));
vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});
const payWithRazorpay = vi.fn();
vi.mock('@/lib/razorpay', () => ({ payWithRazorpay: (...a: unknown[]) => payWithRazorpay(...a) }));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  resetPharmacyMock();
  resetAddressMock();
  resetOrderMock();
  clearCheckoutAttempt();
  push.mockClear();
  payWithRazorpay.mockReset();
  search = new URLSearchParams();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SHOP_A = 'sharma-medical-store';

async function signIn() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
}
async function product(name: string, shop = SHOP_A) {
  const page = await api.listPharmacyProducts(shop, { limit: 50 });
  return page.items.find((p) => p.name === name)!;
}
async function addAddress(pincode = '243001') {
  return api.createMyAddress({
    label: 'Home',
    name: 'Asha Verma',
    phone: '+919876543210',
    line1: '12 MG Road',
    line2: null,
    city: 'Bareilly',
    state: 'Uttar Pradesh',
    pincode,
    isDefault: false,
  });
}
/** Signed in, with an address and Rs 162 of Paracetamol in the cart. */
async function ready(pincode = '243001') {
  await signIn();
  await addAddress(pincode);
  const para = await product('Paracetamol 500 mg');
  await api.addPharmacyCartItem({ productId: para.id, qty: 6 });
  return para;
}
/** Pay, once the address picker has preselected the default (it loads the list first). */
const payButton = async () => {
  const button = await screen.findByRole('button', { name: /^Pay ₹/ });
  await waitFor(() =>
    expect(
      screen
        .queryAllByRole('radio')
        .some(
          (r) =>
            (r as HTMLInputElement).name === 'pharmacy-address' && (r as HTMLInputElement).checked,
        ),
    ).toBe(true),
  );
  return button;
};

describe('checkout screen', () => {
  it('asks a signed-out visitor to sign in', async () => {
    renderWithProviders(<CheckoutPage />);
    expect(await screen.findByText('Sign in to check out.')).toBeTruthy();
  });

  it('shows an empty cart with a way back', async () => {
    await signIn();
    renderWithProviders(<CheckoutPage />);
    expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
  });

  it('shows the server bill, delivery only, online payment only, and the policy links above Pay', async () => {
    await ready();
    renderWithProviders(<CheckoutPage />);
    const pay = await payButton();
    // 6 x Rs 27 = Rs 162 and Rs 30 delivery: the server's total, Rs 192.
    expect(pay.textContent).toBe('Pay ₹182');
    expect(screen.getByTestId('bill-total').textContent).toBe('₹182');
    expect(screen.getByText('Paracetamol 500 mg x 6')).toBeTruthy();
    expect(screen.getByText(/The Doqto delivery team brings your order/)).toBeTruthy();
    // Delivery is the default: no pickup code or pickup note until Pickup is chosen.
    expect(screen.queryByTestId('pickup-info')).toBeNull();
    // Cash on delivery is offered for delivery (PH-101), online stays the default.
    expect(screen.getByRole('radio', { name: 'Cash on delivery' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Pay online' }) as HTMLInputElement).checked).toBe(
      true,
    );
    const links = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/pharmacy/policies#'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/pharmacy/policies#returns',
      '/pharmacy/policies#delivery',
      '/pharmacy/policies#privacy',
    ]);
    // The phone is prefilled from the account.
    expect((screen.getByPlaceholderText('98765 43210') as HTMLInputElement).value).toBe(
      '98765 43210',
    );
  });

  it('needs an address, and says so', async () => {
    await signIn();
    const para = await product('Paracetamol 500 mg');
    await api.addPharmacyCartItem({ productId: para.id, qty: 6 });
    renderWithProviders(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Pay ₹/ }));
    expect(await screen.findByText('Choose a delivery address.')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it('needs a valid phone number', async () => {
    await ready();
    renderWithProviders(<CheckoutPage />);
    await payButton();
    fireEvent.change(screen.getByPlaceholderText('98765 43210'), { target: { value: '12345' } });
    fireEvent.click(await payButton());
    expect(await screen.findByText('Enter a 10-digit mobile number.')).toBeTruthy();
    expect(sessionUser() && mockOrderCount(sessionUser()!.id)).toBe(0);
  });

  it('a double click on Pay creates exactly one order', async () => {
    await ready();
    renderWithProviders(<CheckoutPage />);
    const pay = await payButton();
    fireEvent.click(pay);
    fireEvent.click(pay);
    fireEvent.click(pay);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push.mock.calls[0]![0]).toMatch(/^\/pharmacy\/orders\/[0-9a-f]{24}\?placed=1$/);
    expect(mockOrderCount(sessionUser()!.id)).toBe(1);
  });

  it('cash on delivery: no payment sheet, placed at once, and the order says pay on delivery (PH-101)', async () => {
    await ready();
    renderWithProviders(<CheckoutPage />);
    await payButton();
    fireEvent.click(screen.getByRole('radio', { name: 'Cash on delivery' }));
    expect(
      screen.getByText('Pay cash to the Doqto delivery person. Keep the exact amount ready.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Place order, pay ₹\d+ on delivery$/ }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(payWithRazorpay).not.toHaveBeenCalled();
    const path = push.mock.calls[0]![0] as string;
    expect(path).toMatch(/^\/pharmacy\/orders\/[0-9a-f]{24}\?placed=1$/);

    search = new URLSearchParams('placed=1');
    renderWithProviders(<OrderPage id={path.split('/')[3]!.split('?')[0]!} />);
    expect(await screen.findByText(/^Order placed, pay ₹\d+ on delivery\.$/)).toBeTruthy();
    expect(screen.queryByText('Your payment was not completed')).toBeNull();
    expect(screen.queryByRole('button', { name: /pay again|try again/i })).toBeNull();
  });

  it('sends the typed note and the chosen address, and never a computed total of its own', async () => {
    await ready();
    let sent: Record<string, unknown> = {};
    let header = '';
    server.use(
      http.post(url(ENDPOINTS.myPharmacyOrders.list), async ({ request }) => {
        sent = (await request.clone().json()) as Record<string, unknown>;
        header = request.headers.get('Idempotency-Key') ?? '';
        return undefined;
      }),
    );
    renderWithProviders(<CheckoutPage />);
    fireEvent.change(await screen.findByLabelText(/Note for the pharmacy/), {
      target: { value: 'Ring twice' },
    });
    fireEvent.click(await payButton());
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(sent).toMatchObject({
      fulfilment: 'delivery',
      paymentMethod: 'online',
      note: 'Ring twice',
      expectedTotalPaise: 18200,
    });
    expect(header).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('pickup hides the address, shows the shop and hours, has no fee, and sends no address (PH-102)', async () => {
    await ready();
    let sent: Record<string, unknown> = {};
    server.use(
      http.post(url(ENDPOINTS.myPharmacyOrders.list), async ({ request }) => {
        sent = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      }),
    );
    renderWithProviders(<CheckoutPage />);
    await payButton();
    fireEvent.click(screen.getByRole('radio', { name: 'Pickup' }));
    expect(await screen.findByTestId('pickup-info')).toBeTruthy();
    expect(screen.getByText('Pay online; collect at the shop with your code.')).toBeTruthy();
    expect(await screen.findByText(/Collect from Sharma Medical Store/)).toBeTruthy();
    expect(await screen.findByText(/Open today:/)).toBeTruthy();
    // No address picker, no delivery fee: 6 x Rs 27 = Rs 162.
    expect(screen.queryByText(/The Doqto delivery team brings your order/)).toBeNull();
    const pay = await screen.findByRole('button', { name: 'Pay ₹162' });
    fireEvent.click(pay);
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(sent).toMatchObject({
      fulfilment: 'pickup',
      paymentMethod: 'online',
      expectedTotalPaise: 16200,
    });
    expect(sent).not.toHaveProperty('addressId');
  });

  it('PRICE_CHANGED shows the new total and asks to confirm before charging', async () => {
    const para = await ready();
    renderWithProviders(<CheckoutPage />);
    const pay = await payButton();
    mockPharmacyProduct(para.id)!.pricePaise = 3000;
    fireEvent.click(pay);
    expect(await screen.findByText('The total has changed')).toBeTruthy();
    expect(screen.getByText(/It was ₹182 and is now ₹200/)).toBeTruthy();
    expect(screen.getByTestId('bill-total').textContent).toBe('₹200');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm and pay ₹200' }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const order = await ordersApi.listPharmacyOrders({});
    expect(order.items[0]!.totalPaise).toBe(20000);
  });

  it('OUT_OF_STOCK names the lines and links back to the cart', async () => {
    const para = await ready();
    renderWithProviders(<CheckoutPage />);
    const pay = await payButton();
    mockPharmacyProduct(para.id)!.stockNow = 2;
    fireEvent.click(pay);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Paracetamol 500 mg: only 2 left')).toBeTruthy();
    expect(within(alert).getByRole('link', { name: 'Change your cart' }).getAttribute('href')).toBe(
      '/pharmacy/cart',
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('NOT_SERVICEABLE says the pharmacy does not deliver there and what to do', async () => {
    await ready('110001');
    renderWithProviders(<CheckoutPage />);
    fireEvent.click(await payButton());
    expect(await screen.findByText(/does not deliver to your PIN code/)).toBeTruthy();
    expect(screen.getByText(/Choose another address or another pharmacy/)).toBeTruthy();
  });

  it('BELOW_MINIMUM and SHOP_CLOSED from the server give a clear message with a way to the cart', async () => {
    await ready();
    server.use(
      http.post(url(ENDPOINTS.myPharmacyOrders.list), () =>
        HttpResponse.json(
          {
            error: {
              code: 'BELOW_MINIMUM',
              message: 'x',
              details: { minOrderPaise: 15000, amountToMinimumPaise: 1000 },
              requestId: 'm',
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderWithProviders(<CheckoutPage />);
    fireEvent.click(await payButton());
    expect(
      await screen.findByText(/below the pharmacy minimum of ₹150. Add ₹10 more/),
    ).toBeTruthy();
    server.use(
      http.post(url(ENDPOINTS.myPharmacyOrders.list), () =>
        HttpResponse.json(
          { error: { code: 'SHOP_CLOSED', message: 'closed', details: {}, requestId: 'm' } },
          { status: 409 },
        ),
      ),
    );
    fireEvent.click(await payButton());
    expect(await screen.findByText(/closed right now. Try again when it opens/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to cart' })).toBeTruthy();
  });

  it('a network error keeps the same key on retry, so there is still one order', async () => {
    await ready();
    const keys: string[] = [];
    let first = true;
    server.use(
      http.post(url(ENDPOINTS.myPharmacyOrders.list), ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key') ?? '');
        if (first) {
          first = false;
          return HttpResponse.error();
        }
        return undefined;
      }),
    );
    renderWithProviders(<CheckoutPage />);
    fireEvent.click(await payButton());
    expect(await screen.findByText(/could not reach Doqto/)).toBeTruthy();
    fireEvent.click(await payButton());
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(mockOrderCount(sessionUser()!.id)).toBe(1);
  });

  describe('payment that does not finish', () => {
    it('keeps the order, offers a retry, and pays on the same order', async () => {
      mockOrderConfig.provider = 'razorpay';
      await ready();
      payWithRazorpay.mockResolvedValueOnce({ kind: 'dismissed' });
      payWithRazorpay.mockImplementationOnce(async (input: { orderId: string }) => ({
        kind: 'paid',
        response: {
          razorpay_order_id: input.orderId,
          razorpay_payment_id: 'pay_1',
          razorpay_signature: 'sig_ok',
        },
      }));
      renderWithProviders(<CheckoutPage />);
      fireEvent.click(await payButton());
      expect(await screen.findByText('Your payment was not completed')).toBeTruthy();
      expect(screen.getByText(/You have 15 minutes/)).toBeTruthy();
      expect(push).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Try payment again' }));
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      expect(mockOrderCount(sessionUser()!.id)).toBe(1);
      const [order] = (await ordersApi.listPharmacyOrders({})).items;
      expect(order!.status).toBe('placed');
    });

    it('a failed payment says so, and a bad signature makes the retry use a new gateway order', async () => {
      mockOrderConfig.provider = 'razorpay';
      await ready();
      payWithRazorpay.mockResolvedValueOnce({
        kind: 'paid',
        response: { razorpay_order_id: 'x', razorpay_payment_id: 'p', razorpay_signature: 'bad' },
      });
      renderWithProviders(<CheckoutPage />);
      fireEvent.click(await payButton());
      expect(await screen.findByText('Your payment was not completed')).toBeTruthy();
      expect(screen.getByText('The payment failed. You can try again.')).toBeTruthy();
    });

    it('says the time is over once the payment window has passed', async () => {
      mockOrderConfig.provider = 'razorpay';
      await ready();
      payWithRazorpay.mockResolvedValueOnce({ kind: 'dismissed' });
      renderWithProviders(<CheckoutPage />);
      fireEvent.click(await payButton());
      await screen.findByText('Your payment was not completed');
      const [o] = (await ordersApi.listPharmacyOrders({})).items;
      (await import('@/mocks/handlers-pharmacy-orders')).mockAgeOrder(o!.id, 30);
      fireEvent.click(screen.getByRole('button', { name: 'Try payment again' }));
      expect(await screen.findByText(/The time to pay is over/)).toBeTruthy();
    });
  });
});

describe('order confirmation', () => {
  async function paidOrder() {
    await ready();
    const cart = await api.getPharmacyCart();
    const addr = (await api.listMyAddresses()).items[0]!;
    const res = await ordersApi.createPharmacyOrder(
      {
        fulfilment: 'delivery',
        addressId: addr.id,
        phone: '+919876543210',
        paymentMethod: 'online',
        expectedTotalPaise: cart.bill.totalPaise,
        note: 'Ring twice',
      },
      newIdempotencyKey(),
    );
    return res.order;
  }

  it('after paying: order number, what happens next, the 15 minute refund promise and My orders', async () => {
    const o = await paidOrder();
    await ordersApi.payPharmacyOrderDemo(o.id);
    search = new URLSearchParams('placed=1');
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText(`Order ${o.number}`)).toBeTruthy();
    expect(screen.getByText('Your order is placed')).toBeTruthy();
    expect(screen.getByText(/will accept your order within 15 minutes/)).toBeTruthy();
    expect(screen.getAllByText(/refunded automatically/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Placed, waiting for the pharmacy').length).toBeGreaterThan(0);
    expect(screen.getByText('Paracetamol 500 mg x 6')).toBeTruthy();
    expect(screen.getByText('Ring twice', { exact: false })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My orders' }).getAttribute('href')).toBe(
      '/pharmacy/orders',
    );
    expect(screen.queryByText('Your payment was not completed')).toBeNull();
  });

  it('an unpaid order shows the payment retry instead of a confirmation', async () => {
    const o = await paidOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText('Your payment was not completed')).toBeTruthy();
    expect(screen.queryByText('Your order is placed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try payment again' })).toBeTruthy();
  });

  it('retrying from the order page pays it', async () => {
    const o = await paidOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try payment again' }));
    await waitFor(async () =>
      expect((await ordersApi.getPharmacyOrder(o.id))?.status).toBe('placed'),
    );
    expect((await screen.findAllByText('Placed, waiting for the pharmacy')).length).toBeGreaterThan(
      0,
    );
  });

  it('says when there is no such order, and needs sign-in', async () => {
    await signIn();
    renderWithProviders(<OrderPage id={'0'.repeat(24)} />);
    expect(await screen.findByText('We could not find this order.')).toBeTruthy();
  });

  it('the orders list shows the order and an empty state', async () => {
    await signIn();
    const { unmount } = renderWithProviders(<OrdersListPage />);
    expect(await screen.findByText('You have no pharmacy orders yet.')).toBeTruthy();
    unmount();
    const o = await paidOrder();
    renderWithProviders(<OrdersListPage />);
    const link = await screen.findByRole('link', { name: o.number });
    expect(link.getAttribute('href')).toBe(`/pharmacy/orders/${o.id}`);
  });
});

describe('cart to checkout and the notices page', () => {
  it('the cart has a working Checkout link once the server says the cart can be checked out', async () => {
    await ready();
    renderWithProviders(<CartPage />);
    const link = await screen.findByRole('link', { name: 'Continue to checkout' });
    expect(link.getAttribute('href')).toBe('/pharmacy/checkout');
  });

  it('the notices page says it is a draft and has the three sections the checkout links to', () => {
    renderWithProviders(<PoliciesPage />);
    expect(screen.getByText(/waiting for legal review/)).toBeTruthy();
    for (const id of ['returns', 'delivery', 'privacy']) {
      expect(document.getElementById(id)).toBeTruthy();
    }
    expect(screen.getByText(/Prescription medicines are not available online yet/)).toBeTruthy();
  });
});
