import type { PharmacyOrder } from '@doqto/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import * as api from '@/lib/api/pharmacy';
import * as ordersApi from '@/lib/api/pharmacy-orders';
import { clearCheckoutAttempt, newIdempotencyKey } from '@/lib/pharmacy-checkout';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import {
  mockAgeHistory,
  mockSetOrderStatus,
  mockStartPartialFill,
  resetOrderMock,
} from '@/mocks/handlers-pharmacy-orders';
import { renderWithProviders } from '@/test/render';
import { OrderPage } from './order-page';
import { OrderTimeline } from './order-sections';

vi.setConfig({ testTimeout: 25_000 });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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
  resetAddressMock();
  resetOrderMock();
  clearCheckoutAttempt();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function placeOrder(
  lines = [{ name: 'Paracetamol 500 mg', qty: 6 }],
): Promise<PharmacyOrder> {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
  const addr = await api.createMyAddress({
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
  const page = await api.listPharmacyProducts('sharma-medical-store', { limit: 50 });
  for (const l of lines) {
    await api.addPharmacyCartItem({
      productId: page.items.find((p) => p.name === l.name)!.id,
      qty: l.qty,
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
  return ordersApi.payPharmacyOrderDemo(res.order.id);
}

describe('tracking and the delivery code', () => {
  it('shows the code large only while out for delivery, with the safety note, and names Doqto delivery', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'out_for_delivery');
    renderWithProviders(<OrderPage id={o.id} />);
    expect((await screen.findByTestId('delivery-otp')).textContent).toBe('482913');
    expect(screen.getByText(/only when they are at your door/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
    expect(screen.getByText(/Doqto delivery team has your order/)).toBeTruthy();
    // No rider name or phone is invented: the only phone link is the pharmacy.
    expect(document.querySelectorAll('a[href^="tel:"]')).toHaveLength(1);
  });

  for (const status of ['placed', 'accepted', 'packed', 'delivered'] as const) {
    it(`never shows the code or the delivery note while ${status}`, async () => {
      const o = await placeOrder();
      mockSetOrderStatus(o.id, status);
      renderWithProviders(<OrderPage id={o.id} />);
      await screen.findByText('Order progress', {}, { timeout: 8000 });
      expect(screen.queryByTestId('delivery-otp')).toBeNull();
      expect(screen.queryByText(/Doqto delivery team has your order/)).toBeNull();
    });
  }

  it('shows the pickup code large with Copy, the shop and the deadline, only while ready for pickup (PH-102)', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'ready_for_pickup');
    renderWithProviders(<OrderPage id={o.id} />);
    expect((await screen.findByTestId('pickup-code')).textContent).toBe('482913');
    expect(screen.getByText('Your order is ready for pickup')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
    expect(screen.getByText(/Collect it by/)).toBeTruthy();
    expect(screen.queryByTestId('delivery-otp')).toBeNull();
    // The patient cannot cancel once the order is packed (the transition table).
    expect(screen.queryByRole('button', { name: /Cancel order/ })).toBeNull();
  });

  for (const status of ['packed', 'picked_up', 'cancelled'] as const) {
    it(`never shows the pickup code while ${status}`, async () => {
      const o = await placeOrder();
      mockSetOrderStatus(o.id, status);
      renderWithProviders(<OrderPage id={o.id} />);
      await screen.findByText('Order progress', {}, { timeout: 8000 });
      expect(screen.queryByTestId('pickup-code')).toBeNull();
    });
  }

  it('says Doqto delivery once dispatched, without a code', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'dispatched');
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText(/Doqto delivery team has your order/)).toBeTruthy();
    expect(screen.queryByTestId('delivery-otp')).toBeNull();
  });
});

describe('cancel', () => {
  it('is offered before packing, and cancels with a refund and an optional reason', async () => {
    const o = await placeOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }));
    expect(await screen.findByText('Cancel this order?')).toBeTruthy();
    expect(screen.getByText(/you get a full refund/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reason (optional)'), {
      target: { value: 'Ordered by mistake' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel order' }).at(-1)!);
    expect(await screen.findByText('₹182 refunded')).toBeTruthy();
    expect((await ordersApi.getPharmacyOrder(o.id))?.status).toBe('cancelled');
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  for (const status of ['packed', 'out_for_delivery', 'delivered'] as const) {
    it(`is not offered once ${status}`, async () => {
      const o = await placeOrder();
      mockSetOrderStatus(o.id, status);
      renderWithProviders(<OrderPage id={o.id} />);
      await screen.findByText('Order progress', {}, { timeout: 8000 });
      expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
    });
  }

  it('if the order moved on, explains and refreshes instead of cancelling', async () => {
    const o = await placeOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    const button = await screen.findByRole('button', { name: 'Cancel order' });
    mockSetOrderStatus(o.id, 'packed');
    fireEvent.click(button);
    await screen.findByText('Cancel this order?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel order' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull());
    expect((await ordersApi.getPharmacyOrder(o.id))?.status).toBe('packed');
  });
});

describe('partial fill', () => {
  const lines = [
    { name: 'Paracetamol 500 mg', qty: 6 },
    { name: 'Cough syrup', qty: 1 },
  ];
  async function waiting() {
    const o = await placeOrder(lines);
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Cough' });
    mockSetOrderStatus(o.id, 'accepted');
    mockStartPartialFill(o.id, page.items[0]!.id);
    return o;
  }

  it('lists the unavailable items with the deadline and both answers, and says decline cancels everything', async () => {
    const o = await waiting();
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText('Some items are not available')).toBeTruthy();
    expect(screen.getAllByText(/Cough syrup x 1/).length).toBeGreaterThan(1);
    expect(screen.getByText(/Please answer within about (14|15|16) minutes/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept without these items' })).toBeTruthy();
    expect(
      screen.getAllByText(/whole order is cancelled and you get a full refund/).length,
    ).toBeGreaterThan(0);
  });

  it('accept shows the updated bill and the refund', async () => {
    const o = await waiting();
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept without these items' }));
    expect(
      await screen.findByText(/You accepted the order without the unavailable items. ₹/),
    ).toBeTruthy();
    expect(screen.queryByText('Some items are not available')).toBeNull();
    const after = await ordersApi.getPharmacyOrder(o.id);
    expect(screen.getByTestId('bill-total').textContent).toBe(`₹${after!.bill.totalPaise / 100}`);
  });

  it('decline cancels the whole order with a full refund', async () => {
    const o = await waiting();
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline and cancel the order' }));
    fireEvent.click(
      await screen
        .findByRole('button', { name: 'Decline and cancel the order', hidden: false })
        .then(() =>
          screen.getAllByRole('button', { name: 'Decline and cancel the order' }).at(-1)!,
        ),
    );
    await waitFor(async () =>
      expect((await ordersApi.getPharmacyOrder(o.id))?.status).toBe('cancelled'),
    );
    expect((await ordersApi.getPharmacyOrder(o.id))?.payment.refundedPaise).toBe(o.bill.totalPaise);
  });

  it('an answer that is already given is explained and the order refreshed', async () => {
    const o = await waiting();
    renderWithProviders(<OrderPage id={o.id} />);
    const accept = await screen.findByRole('button', { name: 'Accept without these items' });
    await ordersApi.acceptPharmacyPartialFill(o.id);
    fireEvent.click(accept);
    await waitFor(() => expect(screen.queryByText('Some items are not available')).toBeNull());
  });
});

describe('report a problem', () => {
  it('is not offered before delivery', async () => {
    const o = await placeOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    await screen.findByText('Order progress', {}, { timeout: 8000 });
    expect(screen.queryByText('Report a problem')).toBeNull();
  });

  it('offers the fixed reasons and needs a note once delivered', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'delivered');
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText('Report a problem', {}, { timeout: 8000 })).toBeTruthy();
    for (const label of ['wrong item', 'damaged item', 'missing item', 'not delivered', 'other']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Write at least 3 characters.')).toBeTruthy();
    expect((await ordersApi.getPharmacyOrder(o.id))?.dispute).toBeFalsy();
  });

  it('sends the report, says we will contact you, and shows the open report instead of the form afterwards', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'delivered');
    const { unmount } = renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(await screen.findByLabelText('damaged item'));
    fireEvent.change(screen.getByLabelText('A few words about it'), {
      target: { value: 'Box was torn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/Thank you. We have your report/)).toBeTruthy();
    expect((await ordersApi.getPharmacyOrder(o.id))?.dispute).toMatchObject({
      kind: 'damaged_item',
      status: 'open',
    });
    unmount();
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText(/already reported this/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
  });

  it('after the window it says so instead of showing the form', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'delivered');
    mockAgeHistory(o.id, 49);
    renderWithProviders(<OrderPage id={o.id} />);
    expect(await screen.findByText(/time to report a problem has passed \(48 hours/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
  });
});

describe('invoice', () => {
  it('is not offered before delivery', async () => {
    const o = await placeOrder();
    renderWithProviders(<OrderPage id={o.id} />);
    await screen.findByText('Order progress', {}, { timeout: 8000 });
    expect(screen.queryByRole('button', { name: 'Download invoice' })).toBeNull();
  });

  it('downloads the PDF for a delivered order', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'delivered');
    const create = vi.fn(() => 'blob:invoice');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    renderWithProviders(<OrderPage id={o.id} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Download invoice' }, { timeout: 8000 }),
    );
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(revoke).toHaveBeenCalledWith('blob:invoice');
  });

  it('says so when the invoice is not ready (409)', async () => {
    const o = await placeOrder();
    mockSetOrderStatus(o.id, 'delivered');
    renderWithProviders(<OrderPage id={o.id} />);
    const button = await screen.findByRole('button', { name: 'Download invoice' });
    // The order was changed behind the page's back: the server refuses.
    mockSetOrderStatus(o.id, 'dispatched');
    fireEvent.click(button);
    expect(
      await screen.findByText('The invoice is ready once the order is delivered.'),
    ).toBeTruthy();
  });
});

describe('who received the order (DL-03)', () => {
  const history = [
    {
      status: 'delivered' as const,
      at: '2026-11-28T10:00:00.000Z',
      actor: 'doqto_delivery' as const,
      note: null,
    },
  ];

  it('says who received it, and the relation only for a neighbour or security', () => {
    renderWithProviders(
      <OrderTimeline
        order={{ statusHistory: history, receivedBy: 'Ramesh', receivedByRelation: 'neighbour' } as PharmacyOrder}
      />,
    );
    expect(screen.getByText('Delivered, received by Ramesh (neighbour)')).toBeTruthy();
  });

  it('shows the name alone when the relation is not neighbour or security', () => {
    renderWithProviders(
      <OrderTimeline
        order={{ statusHistory: history, receivedBy: 'Ramesh', receivedByRelation: null } as PharmacyOrder}
      />,
    );
    expect(screen.getByText('Delivered, received by Ramesh')).toBeTruthy();
    expect(screen.queryByText(/neighbour/)).toBeNull();
  });

  it('shows nothing when nobody recorded a name', () => {
    renderWithProviders(
      <OrderTimeline order={{ statusHistory: history, receivedBy: null } as PharmacyOrder} />,
    );
    expect(screen.queryByText(/received by/)).toBeNull();
  });
});
