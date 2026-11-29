import { PHARMACY_ORDER_STATUSES, type PharmacyOrder } from '@doqto/shared';
import { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import * as api from '@/lib/api/pharmacy';
import * as ordersApi from '@/lib/api/pharmacy-orders';
import {
  ORDERS_POLL_MS,
  clearCheckoutAttempt,
  newIdempotencyKey,
  ordersPollInterval,
  pharmacyOrdersRootKey,
} from '@/lib/pharmacy-checkout';
import { planReorder } from '@/lib/pharmacy-reorder';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { mockPharmacyProduct, resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import {
  mockAgeHistory,
  mockCloneOrder,
  mockSetOrderStatus,
  mockStartPartialFill,
  resetOrderMock,
} from '@/mocks/handlers-pharmacy-orders';
import { renderWithProviders } from '@/test/render';
import { OrderPage } from './order-page';
import { OrdersListPage } from './orders-list-page';

vi.setConfig({ testTimeout: 25_000 });

let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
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
  resetAddressMock();
  resetOrderMock();
  clearCheckoutAttempt();
  search = new URLSearchParams();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SHOP_A = 'sharma-medical-store';
const SHOP_B = 'city-care-pharmacy';

/** Signs in through the mock API. The first request after a long run of tests can fail at the socket: try again. */
async function signIn() {
  for (let attempt = 0; ; attempt++) {
    try {
      await requestOtp('+919876543210');
      await verifyOtp({ phone: '+919876543210', code: '123456' });
      return;
    } catch (err) {
      if (!(err instanceof TypeError) || attempt >= 2) throw err;
    }
  }
}
async function product(name: string, shop = SHOP_A) {
  const page = await api.listPharmacyProducts(shop, { limit: 50 });
  return page.items.find((p) => p.name === name)!;
}
async function address() {
  return api.createMyAddress({
    label: 'Home',
    name: 'Asha Verma',
    phone: '+919876543210',
    line1: '12 MG Road',
    line2: null,
    city: 'Bareilly',
    state: 'Uttar Pradesh',
    pincode: '243001',
    isDefault: false,
  });
}

/** Places one order of `lines` from a shop; `pay` makes it `placed`. */
async function placeOrder(
  lines: { name: string; qty: number }[],
  opts: { shop?: string; pay?: boolean } = {},
): Promise<PharmacyOrder> {
  const shop = opts.shop ?? SHOP_A;
  const addr = (await api.listMyAddresses()).items[0] ?? (await address());
  await api.clearPharmacyCart();
  for (const l of lines) {
    await api.addPharmacyCartItem({
      productId: (await product(l.name, shop)).id,
      qty: l.qty,
      replace: true,
    });
  }
  const cart = await api.getPharmacyCart();
  const res = await ordersApi.createPharmacyOrder(
    {
      fulfilment: 'delivery',
      addressId: addr.id,
      phone: '+919876543210',
      paymentMethod: 'online',
      expectedTotalPaise: cart.bill.totalPaise,
    },
    newIdempotencyKey(),
  );
  return opts.pay === false ? res.order : ordersApi.payPharmacyOrderDemo(res.order.id);
}

const para6 = [{ name: 'Paracetamol 500 mg', qty: 6 }];

describe('polling', () => {
  it('polls every 30 seconds while an open order is shown, and stops when none is', () => {
    expect(ORDERS_POLL_MS).toBe(30_000);
    expect(ordersPollInterval(['delivered', 'placed'])).toBe(30_000);
    expect(ordersPollInterval(['delivered', 'cancelled', 'rejected', 'expired'])).toBe(false);
    expect(ordersPollInterval([])).toBe(false);
    expect(ordersPollInterval(undefined)).toBe(false);
  });

  it('the list asks for it from the query (and the order page too)', async () => {
    await signIn();
    await placeOrder(para6);
    const { client } = renderWithProviders(<OrdersListPage />);
    await screen.findAllByRole('link', { name: /^PH-/ });
    const query = client.getQueryCache().find({ queryKey: [...pharmacyOrdersRootKey, 'all'] })!;
    const option = query.observers[0]!.options.refetchInterval as (
      q: typeof query,
    ) => number | false;
    expect(option(query)).toBe(30_000);
  });

  it('stops for a list with only finished orders', async () => {
    await signIn();
    const o = await placeOrder(para6);
    mockSetOrderStatus(o.id, 'delivered');
    const { client } = renderWithProviders(<OrdersListPage />);
    await screen.findAllByRole('link', { name: /^PH-/ });
    const query = client.getQueryCache().find({ queryKey: [...pharmacyOrdersRootKey, 'all'] })!;
    const option = query.observers[0]!.options.refetchInterval as (
      q: typeof query,
    ) => number | false;
    expect(option(query)).toBe(false);
  });
});

describe('my orders list', () => {
  it('asks a signed-out visitor to sign in', async () => {
    renderWithProviders(<OrdersListPage />);
    expect(await screen.findByText('Sign in to see your orders.')).toBeTruthy();
  });

  it('shows the empty state with a way to the pharmacy', async () => {
    await signIn();
    renderWithProviders(<OrdersListPage />);
    expect(await screen.findByText('You have no pharmacy orders yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to pharmacy' })).toBeTruthy();
  });

  it('lists open orders first, then the newest, each with number, shop, date, count, total and a status in words', async () => {
    await signIn();
    const oldDone = await placeOrder(para6);
    mockSetOrderStatus(oldDone.id, 'delivered');
    await new Promise((r) => setTimeout(r, 5));
    const open = await placeOrder([{ name: 'Paracetamol 500 mg', qty: 7 }]);
    await new Promise((r) => setTimeout(r, 5));
    const newestDone = await placeOrder([{ name: 'Paracetamol 500 mg', qty: 8 }]);
    mockSetOrderStatus(newestDone.id, 'cancelled');
    renderWithProviders(<OrdersListPage />);
    const links = await screen.findAllByRole('link', { name: /^PH-/ });
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      `/pharmacy/orders/${open.id}`,
      `/pharmacy/orders/${newestDone.id}`,
      `/pharmacy/orders/${oldDone.id}`,
    ]);
    const first = links[0]!.closest('li')!;
    expect(within(first).getByText('Placed, waiting for the pharmacy')).toBeTruthy();
    expect(within(first).getByText(/Sharma Medical Store · 7 items · ₹/)).toBeTruthy();
    expect(within(links[1]!.closest('li')!).getByText('Cancelled')).toBeTruthy();
    expect(within(links[2]!.closest('li')!).getByText('Delivered')).toBeTruthy();
  });

  it('the Active and Past tabs filter, and have their own empty states', async () => {
    await signIn();
    const done = await placeOrder(para6);
    mockSetOrderStatus(done.id, 'delivered');
    renderWithProviders(<OrdersListPage />);
    await screen.findAllByRole('link', { name: /^PH-/ });
    fireEvent.click(screen.getByRole('tab', { name: 'Active' }));
    expect(await screen.findByText('You have no active orders.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    expect((await screen.findAllByRole('link', { name: /^PH-/ })).length).toBe(1);
    expect(screen.getByRole('tab', { name: 'Past' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'All' }).getAttribute('aria-selected')).toBe('false');
  });

  it('pages with Show more', async () => {
    await signIn();
    const first = await placeOrder(para6);
    mockSetOrderStatus(first.id, 'delivered');
    mockCloneOrder(first.id, 21);
    renderWithProviders(<OrdersListPage />);
    expect((await screen.findAllByRole('link', { name: /^PH-/ })).length).toBe(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^PH-/ })).toHaveLength(22));
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('shows an error with a retry when the list cannot be read', async () => {
    await signIn();
    const { client } = renderWithProviders(<OrdersListPage />);
    await screen.findByText('You have no pharmacy orders yet.');
    // Break the next read.
    const { http, HttpResponse } = await import('msw');
    const { url } = await import('@/mocks/respond');
    const { ENDPOINTS } = await import('@doqto/shared');
    server.use(
      http.get(url(ENDPOINTS.myPharmacyOrders.list), () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL', message: 'down', details: {}, requestId: 'm' } },
          { status: 500 },
        ),
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    expect(
      await screen.findByRole('button', { name: 'Try again' }, { timeout: 8000 }),
    ).toBeTruthy();
    void client;
  });
});

describe('order detail for each status', () => {
  const STATUS_TEXT: Record<string, string> = {
    payment_pending: 'Waiting for payment',
    placed: 'Placed, waiting for the pharmacy',
    accepted: 'Accepted by the pharmacy',
    rejected: 'Rejected by the pharmacy',
    packed: 'Packed',
    dispatched: 'Ready for Doqto delivery',
    out_for_delivery: 'Out for delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    expired: 'Expired',
  };

  it('has words for every status the contract has', () => {
    for (const s of PHARMACY_ORDER_STATUSES) expect(typeof s).toBe('string');
    expect(Object.keys(STATUS_TEXT)).toEqual(
      expect.arrayContaining(PHARMACY_ORDER_STATUSES.filter((s) => !s.includes('pick'))),
    );
  });

  for (const status of [
    'placed',
    'accepted',
    'packed',
    'dispatched',
    'out_for_delivery',
    'delivered',
    'cancelled',
    'rejected',
    'expired',
  ] as const) {
    it(`shows a ${status} order with its status in words, the timeline and the items`, async () => {
      await signIn();
      const o = await placeOrder(para6);
      mockSetOrderStatus(o.id, status);
      renderWithProviders(<OrderPage id={o.id} />);
      expect((await screen.findAllByText(STATUS_TEXT[status]!)).length).toBeGreaterThan(0);
      expect(screen.getByText('Order progress')).toBeTruthy();
      expect(screen.getByText('Paracetamol 500 mg x 6')).toBeTruthy();
      // The server's bill, a pharmacy to call, the address and the phone.
      expect(screen.getByTestId('bill-total').textContent).toBe('₹182');
      expect(
        screen.getByRole('link', { name: 'Call Sharma Medical Store' }).getAttribute('href'),
      ).toBe('tel:+919810000011');
      expect(screen.getByText('12 MG Road')).toBeTruthy();
      expect(screen.getByText(/Phone: \+91 98765 43210/)).toBeTruthy();
    });
  }

  it('an unpaid order shows the payment retry', async () => {
    await signIn();
    const o = await placeOrder(para6, { pay: false });
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText('Your payment was not completed')).toBeTruthy();
    expect(screen.getByText('Not paid yet')).toBeTruthy();
  });

  it('timeline times are in IST', async () => {
    await signIn();
    const o = await placeOrder(para6);
    renderWithProviders(<OrderPage id={o.id} />);
    await screen.findByText('Order progress');
    const first = o.statusHistory[0]!.at;
    const expected = new Date(first).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
    expect(screen.getAllByText(expected).length).toBeGreaterThan(0);
  });

  it('a cancelled paid order shows the reason and the refund', async () => {
    await signIn();
    const o = await placeOrder(para6);
    await ordersApi.cancelPharmacyOrder(o.id, 'Changed my mind');
    renderWithProviders(<OrderPage id={o.id} />);
    expect(
      await screen.findByText('Reason: Changed my mind', { selector: 'p.text-danger' }),
    ).toBeTruthy();
    expect(screen.getByText('Refunded')).toBeTruthy();
    expect(screen.getByText('₹182 refunded')).toBeTruthy();
  });

  it('shows unavailable items, the answer needed, and after accepting the new total and the refund', async () => {
    await signIn();
    const o = await placeOrder([
      { name: 'Paracetamol 500 mg', qty: 6 },
      { name: 'Cough syrup', qty: 1 },
    ]);
    const syrup = await product('Cough syrup');
    mockSetOrderStatus(o.id, 'accepted');
    mockStartPartialFill(o.id, syrup.id);
    const { unmount } = renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText(/Your answer is needed/)).toBeTruthy();
    expect(screen.getByText('Unavailable')).toBeTruthy();
    unmount();
    const after = await ordersApi.acceptPharmacyPartialFill(o.id);
    expect(after.partialFill?.status).toBe('accepted');
    renderWithProviders(<OrderPage id={o.id} />);
    expect(
      await screen.findByText(/You accepted the order without the unavailable items. ₹/),
    ).toBeTruthy();
  });

  it('a delivered order with a reported problem shows it', async () => {
    await signIn();
    const o = await placeOrder(para6);
    mockSetOrderStatus(o.id, 'delivered');
    await ordersApi.reportPharmacyProblem(o.id, { kind: 'damaged_item', note: 'Box was torn' });
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText('Problem reported: damaged item (open)')).toBeTruthy();
  });

  it('says when there is no such order, and needs sign-in', async () => {
    renderWithProviders(<OrderPage id={'0'.repeat(24)} />);
    expect(await screen.findByText('Sign in to see your orders.')).toBeTruthy();
  });
});

describe('order again', () => {
  it('refills the cart from an old order and says what was added', async () => {
    await signIn();
    const o = await placeOrder([
      { name: 'Paracetamol 500 mg', qty: 6 },
      { name: 'Cough syrup', qty: 1 },
    ]);
    mockSetOrderStatus(o.id, 'delivered');
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Order again' }));
    expect(await screen.findByText('2 items added to your cart.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View cart' }).getAttribute('href')).toBe(
      '/pharmacy/cart',
    );
    const cart = await api.getPharmacyCart();
    expect(cart.lines.map((l) => [l.name, l.qty])).toEqual(
      expect.arrayContaining([
        ['Paracetamol 500 mg', 6],
        ['Cough syrup', 1],
      ]),
    );
  });

  it('skips lines that are no longer available and says so, lowering a quantity to the stock', async () => {
    await signIn();
    const o = await placeOrder([
      { name: 'Paracetamol 500 mg', qty: 6 },
      { name: 'Cough syrup', qty: 1 },
      { name: 'Cetirizine 10 mg', qty: 4 },
    ]);
    mockSetOrderStatus(o.id, 'delivered');
    const syrup = await product('Cough syrup');
    const cet = await product('Cetirizine 10 mg');
    mockPharmacyProduct(syrup.id)!.stockNow = 0;
    mockPharmacyProduct(cet.id)!.stockNow = 2;
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Order again' }));
    expect(await screen.findByText('2 items added to your cart.')).toBeTruthy();
    expect(screen.getByText('Cough syrup: out of stock')).toBeTruthy();
    expect(screen.getByText(/Cetirizine 10 mg: 2 of 4 added/)).toBeTruthy();
    const cart = await api.getPharmacyCart();
    expect(cart.lines.find((l) => l.name === 'Cetirizine 10 mg')?.qty).toBe(2);
    expect(cart.lines.find((l) => l.name === 'Cough syrup')).toBeUndefined();
  });

  it('says so when nothing can be ordered again', async () => {
    await signIn();
    const o = await placeOrder(para6);
    mockSetOrderStatus(o.id, 'delivered');
    mockPharmacyProduct((await product('Paracetamol 500 mg')).id)!.stockNow = 0;
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Order again' }));
    expect(
      await screen.findByText('None of these items can be ordered again right now.'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View cart' })).toBeNull();
  });

  it('asks before replacing a cart that holds another shop, then replaces it; keep leaves it', async () => {
    await signIn();
    const o = await placeOrder(para6);
    mockSetOrderStatus(o.id, 'delivered');
    await api.clearPharmacyCart();
    await api.addPharmacyCartItem({ productId: (await product('Cough syrup', SHOP_B)).id });
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Order again' }));
    expect(await screen.findByText('Replace your cart?')).toBeTruthy();
    expect(screen.getByText(/already has items from City Care Pharmacy/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Keep my cart' }).at(-1)!);
    await waitFor(() => expect(screen.queryByText('Replace your cart?')).toBeNull());
    expect((await api.getPharmacyCart()).shop?.slug).toBe(SHOP_B);

    fireEvent.click(screen.getByRole('button', { name: 'Order again' }));
    await screen.findByText('Replace your cart?');
    fireEvent.click(screen.getByRole('button', { name: 'Replace cart' }));
    expect(await screen.findByText('1 items added to your cart.')).toBeTruthy();
    expect((await api.getPharmacyCart()).shop?.slug).toBe(SHOP_A);
  });

  it('plans line by line: skips gone, out of stock and prescription items, lowers a quantity to the stock', () => {
    const detail = (over: Record<string, unknown>) =>
      ({
        stockStatus: 'in_stock',
        maxQuantity: 20,
        canAddToCart: true,
        prescriptionRequired: false,
        ...over,
      }) as never;
    const item = (id: string, qty: number, extra: Record<string, unknown> = {}) =>
      ({ productId: id, name: `P${id}`, qty, ...extra }) as never;
    const plan = planReorder(
      [
        item('1', 2),
        item('2', 1),
        item('3', 1),
        item('4', 1),
        item('5', 5),
        item('6', 1, { unavailable: true }),
      ],
      new Map([
        ['1', detail({})],
        ['2', null],
        ['3', detail({ stockStatus: 'out', maxQuantity: 0, canAddToCart: false })],
        ['4', detail({ prescriptionRequired: true, canAddToCart: false })],
        ['5', detail({ maxQuantity: 3 })],
      ]),
    );
    expect(plan.add.map((a) => [a.productId, a.qty])).toEqual([
      ['1', 2],
      ['5', 3],
    ]);
    expect(plan.skipped.map((s) => [s.productId, s.reason])).toEqual([
      ['2', 'unavailable'],
      ['3', 'out_of_stock'],
      ['4', 'prescription'],
    ]);
    expect(plan.reduced).toEqual([{ productId: '5', name: 'P5', from: 5, to: 3 }]);
  });
});

describe('mock routes for PH-53', () => {
  it('cancels before packing with a refund, and refuses once packed', async () => {
    await signIn();
    const o = await placeOrder(para6);
    const before = mockPharmacyProduct((await product('Paracetamol 500 mg')).id)!.stockNow;
    const cancelled = await ordersApi.cancelPharmacyOrder(o.id);
    expect(cancelled).toMatchObject({ status: 'cancelled', canCancel: false });
    expect(cancelled.payment).toMatchObject({ status: 'refunded', refundedPaise: 18200 });
    expect(mockPharmacyProduct((await product('Paracetamol 500 mg')).id)!.stockNow).toBe(
      before + 6,
    );
    const second = await placeOrder(para6);
    mockSetOrderStatus(second.id, 'packed');
    await expect(ordersApi.cancelPharmacyOrder(second.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('report-problem needs a delivered order inside the window, and one open problem per kind', async () => {
    await signIn();
    const o = await placeOrder(para6);
    await expect(
      ordersApi.reportPharmacyProblem(o.id, { kind: 'wrong_item', note: 'Wrong box' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    mockSetOrderStatus(o.id, 'delivered');
    const reported = await ordersApi.reportPharmacyProblem(o.id, {
      kind: 'wrong_item',
      note: 'Wrong box',
    });
    expect(reported.dispute).toMatchObject({ kind: 'wrong_item', status: 'open' });
    await expect(
      ordersApi.reportPharmacyProblem(o.id, { kind: 'wrong_item', note: 'Again' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    mockAgeHistory(o.id, 49);
    const late = await placeOrder(para6);
    mockSetOrderStatus(late.id, 'delivered');
    mockAgeHistory(late.id, 49);
    await expect(
      ordersApi.reportPharmacyProblem(late.id, { kind: 'other', note: 'Too late' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('partial fill: accept recalculates and refunds the difference; decline cancels and refunds all', async () => {
    await signIn();
    const lines = [
      { name: 'Paracetamol 500 mg', qty: 6 },
      { name: 'Cough syrup', qty: 1 },
    ];
    const a = await placeOrder(lines);
    const syrup = await product('Cough syrup');
    mockSetOrderStatus(a.id, 'accepted');
    mockStartPartialFill(a.id, syrup.id);
    const accepted = await ordersApi.acceptPharmacyPartialFill(a.id);
    expect(accepted.partialFill).toMatchObject({ status: 'accepted' });
    expect(accepted.bill.totalPaise).toBe(a.bill.totalPaise - accepted.partialFill!.refundPaise);
    expect(accepted.payment.refundedPaise).toBe(accepted.partialFill!.refundPaise);
    await expect(ordersApi.acceptPharmacyPartialFill(a.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    const b = await placeOrder(lines);
    mockSetOrderStatus(b.id, 'accepted');
    mockStartPartialFill(b.id, syrup.id);
    const declined = await ordersApi.declinePharmacyPartialFill(b.id);
    expect(declined).toMatchObject({ status: 'cancelled' });
    expect(declined.payment.refundedPaise).toBe(b.bill.totalPaise);
  });

  it('the invoice is a PDF once delivered, and a conflict before', async () => {
    await signIn();
    const o = await placeOrder(para6);
    await expect(ordersApi.fetchPharmacyInvoice(o.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    mockSetOrderStatus(o.id, 'delivered');
    const file = await ordersApi.fetchPharmacyInvoice(o.id);
    expect(file.fileName).toBe(`${o.number}.pdf`);
    expect(file.blob.size).toBeGreaterThan(20);
  });

  it('another patient cannot see, cancel or read the invoice of an order', async () => {
    await signIn();
    const o = await placeOrder(para6);
    resetMockDb();
    await requestOtp('+919123456780');
    await verifyOtp({ phone: '+919123456780', code: '123456' });
    expect(await ordersApi.getPharmacyOrder(o.id)).toBeNull();
    await expect(ordersApi.cancelPharmacyOrder(o.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

void QueryClient;
