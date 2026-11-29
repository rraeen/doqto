import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockPharmacyOrdersClient } from '@/lib/api/pharmacy-orders';
import type { OrderRights } from '@/lib/api/pharmacy-orders-logic';
import { PharmacyDispatchBoard } from './dispatch-board';
import { SlipBody } from './order-slip';
import { PharmacyOrdersPanel } from './orders-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@/lib/auth', () => ({ getMe: vi.fn(), meKey: ['me'] }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const unit = 'a'.repeat(24);
const all: OrderRights = { orders: true, dispatch: true };
const ordersOnly: OrderRights = { orders: true, dispatch: false };

afterEach(cleanup);

function setup(
  ui: (client: ReturnType<typeof createMockPharmacyOrdersClient>) => React.ReactElement,
  client = createMockPharmacyOrdersClient({ delayMs: 0 }),
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{ui(client)}</QueryClientProvider>);
  return client;
}

const panel =
  (rights = all, now?: Date) =>
  (client: ReturnType<typeof createMockPharmacyOrdersClient>) => (
    <PharmacyOrdersPanel
      unitId={unit}
      rights={rights}
      client={client}
      nowOverride={now}
      pollMs={60_000}
    />
  );

describe('orders inbox', () => {
  it('lists orders with status chips, the waiting badge and time left on new orders', async () => {
    setup(panel());
    await screen.findByText('PH-20261127-4801');
    expect(await screen.findByText('Waiting for you: 3')).toBeTruthy();
    expect(screen.getAllByText('New').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^\d+:\d{2} left$/).length).toBe(3);
    expect(screen.getAllByText('Delivered').length).toBeGreaterThan(0);
  });

  it('filters by status and shows a no-match state with a way back', async () => {
    setup(panel());
    await screen.findByText('PH-20261127-4801');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'delivered' } });
    await waitFor(() => expect(screen.queryByText('PH-20261127-4801')).toBeNull());
    expect((await screen.findAllByText('PH-20261127-4809')).length).toBe(1);
    fireEvent.change(screen.getByLabelText('Search by order number or phone'), {
      target: { value: 'zzzz' },
    });
    expect(await screen.findByText('No order matches', {}, { timeout: 2000 })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('PH-20261127-4801')).toBeTruthy();
  });

  it('filters by date on the loaded orders', async () => {
    setup(panel());
    await screen.findByText('PH-20261127-4801');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: 'today' } });
    // The delivered order from three days ago goes, the one placed this morning stays.
    expect(screen.queryByText('PH-20261127-4810')).toBeNull();
    expect(screen.getByText('PH-20261127-4801')).toBeTruthy();
    expect(screen.getByText(/The date filter applies to the orders loaded so far./)).toBeTruthy();
  });

  it('shows the empty state and the error state with retry', async () => {
    setup(panel(), createMockPharmacyOrdersClient({ delayMs: 0, empty: true }));
    expect(await screen.findByText('No orders yet')).toBeTruthy();
    cleanup();
    const bad = createMockPharmacyOrdersClient({ delayMs: 0 });
    bad.list = vi.fn().mockRejectedValue(new Error('down'));
    setup(panel(), bad);
    expect(await screen.findByText(/Could not load orders/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('polls the list', async () => {
    const client = createMockPharmacyOrdersClient({ delayMs: 0 });
    const spy = vi.spyOn(client, 'list');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PharmacyOrdersPanel unitId={unit} rights={all} client={client} pollMs={50} />
      </QueryClientProvider>,
    );
    await screen.findByText('PH-20261127-4801');
    const before = spy.mock.calls.length;
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before + 1), {
      timeout: 2000,
    });
  });

  it('rings and reports a new order that arrives after the first load, when sound is on', async () => {
    const ctx = { createOscillator: vi.fn(), createGain: vi.fn(), close: vi.fn(), currentTime: 0 };
    const AudioContext = vi.fn(() => ctx);
    vi.stubGlobal('AudioContext', AudioContext);
    Object.defineProperty(window, 'AudioContext', { value: AudioContext, configurable: true });
    const client = setup((c) => (
      <PharmacyOrdersPanel unitId={unit} rights={all} client={c} pollMs={50} />
    ));
    await screen.findByText('Waiting for you: 3');
    fireEvent.click(screen.getByLabelText('Play a sound for new orders'));
    AudioContext.mockClear();
    client.add('placed');
    expect(await screen.findByText('Waiting for you: 4', {}, { timeout: 2000 })).toBeTruthy();
    expect(AudioContext).toHaveBeenCalled();
    window.localStorage.removeItem('doqto_pharmacy_orders_sound');
    vi.unstubAllGlobals();
  });
});

describe('pickup orders (PH-102)', () => {
  it('shows the Pickup badge, takes the code, counts wrong ones and marks it picked up', async () => {
    setup(panel());
    fireEvent.click(await screen.findByRole('button', { name: 'Open order PH-20261127-4816' }));
    expect(await screen.findByText('Pickup order: no delivery address.')).toBeTruthy();
    expect(screen.getAllByText('Pickup').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Ready for Doqto delivery' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark picked up' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Tries left: 5')).toBeTruthy();
    const input = within(dialog).getByLabelText('Pickup code');
    fireEvent.change(input, { target: { value: '111111' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark picked up' }));
    expect(await within(dialog).findByText('That code is not right. Tries left: 4.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Pickup code'), { target: { value: '482913' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark picked up' }));
    expect(await screen.findByText('Order picked up. Thank you.')).toBeTruthy();
  });
});

describe('order detail and actions', () => {
  async function open(number: string) {
    await screen.findByText(number);
    fireEvent.click(screen.getByRole('button', { name: `Open order ${number}` }));
    return screen.findByText(`Order ${number}`);
  }

  it('shows items, address, phone, payment, note and history, and never a delivery code', async () => {
    setup(panel());
    await open('PH-20261127-4801');
    expect(screen.getByText('Please ring the bell twice.')).toBeTruthy();
    expect(screen.getByText(/Gandhi Nagar/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '+919876500012' })).toBeTruthy();
    expect(screen.getByText(/Paid online · Paid/)).toBeTruthy();
    expect(screen.getByText('History')).toBeTruthy();
    expect(screen.getByText('GST included')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/otp|delivery code/i);
  });

  it('accepts a new order, then packs it, then hands it over', async () => {
    setup(panel());
    await open('PH-20261127-4801');
    fireEvent.click(screen.getByRole('button', { name: 'Accept order' }));
    expect(await screen.findByText('Order accepted. Pack it and mark it ready.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark packed' }));
    expect(await screen.findByText('Order marked packed.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Ready for Doqto delivery' }));
    expect(await screen.findByText('Order handed over to Doqto delivery.')).toBeTruthy();
    // After hand over the shop has no more buttons.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark packed' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('needs a reason to reject, then rejects', async () => {
    const client = setup(panel());
    await open('PH-20261127-4802');
    fireEvent.click(screen.getByRole('button', { name: 'Reject order' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject order' }));
    expect(await within(dialog).findByText('Write at least 3 characters.')).toBeTruthy();
    expect((await client.get(unit, '000000000000000000005002')).status).toBe('placed');

    fireEvent.change(within(dialog).getByLabelText('Reason, shown to the patient'), {
      target: { value: 'We are out of stock' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject order' }));
    expect(await screen.findByText('Order rejected. The patient has been told.')).toBeTruthy();
    const o = await client.get(unit, '000000000000000000005002');
    expect(o).toMatchObject({ status: 'rejected', reason: 'We are out of stock' });
  });

  it('cancels only an accepted order, with a reason', async () => {
    setup(panel());
    await open('PH-20261127-4804');
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept order' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason, shown to the patient'), {
      target: { value: 'Shop closing early' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel order' }));
    expect(await screen.findByText('Order cancelled. The patient has been told.')).toBeTruthy();
  });

  it('shows only the buttons the status and the role allow', async () => {
    setup(panel(ordersOnly));
    await open('PH-20261127-4806'); // packed
    expect(screen.queryByRole('button', { name: 'Ready for Doqto delivery' })).toBeNull();
    cleanup();
    setup(panel(all));
    await open('PH-20261127-4806');
    expect(screen.getByRole('button', { name: 'Ready for Doqto delivery' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark packed' })).toBeNull();
  });

  it('has no rider, assignment or code entry for a dispatched order', async () => {
    setup(panel());
    await open('PH-20261127-4807');
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).not.toContain('Mark packed');
    expect(document.body.textContent).not.toMatch(/rider|assign|enter the code/i);
    expect(screen.getByRole('link', { name: 'Packing slip' })).toBeTruthy();
  });

  it('tells the shop when time is up on a new order', async () => {
    const late = new Date(Date.now() + 60 * 60_000);
    setup(panel(all, late));
    await screen.findByText('PH-20261127-4801');
    expect(screen.getAllByText('Time is up').length).toBeGreaterThan(0);
  });

  it('shows the latest state when the order has moved on', async () => {
    const client = setup(panel());
    await open('PH-20261127-4801');
    // Another person accepts it in the meantime.
    await client.act(unit, '000000000000000000005001', 'accept');
    fireEvent.click(screen.getByRole('button', { name: 'Accept order' }));
    expect(
      await screen.findByText('This order has changed. The latest status is shown.'),
    ).toBeTruthy();
  });
});

describe('dispatch board', () => {
  it('has pack, hand over, Doqto delivery and pickup columns', async () => {
    setup((c) => <PharmacyDispatchBoard unitId={unit} rights={all} client={c} pollMs={60_000} />);
    expect(await screen.findByRole('region', { name: 'To pack (3)' })).toBeTruthy();
    const handOver = await screen.findByRole('region', { name: 'Ready to hand over (2)' });
    expect(screen.getByRole('region', { name: 'With Doqto delivery (1)' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Ready for pickup (1)' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/rider|assign|code/i);
    // A pickup order is marked ready for pickup, a delivery order is handed to Doqto: one button each.
    expect(within(handOver).getAllByText('Pickup')).toHaveLength(1);
    expect(
      within(handOver).getAllByRole('button', { name: 'Ready for Doqto delivery' }),
    ).toHaveLength(1);
    expect(within(handOver).getAllByRole('button', { name: 'Mark ready for pickup' })).toHaveLength(
      1,
    );
    fireEvent.click(
      within(handOver).getByRole('button', {
        name: 'Ready for Doqto delivery',
      }),
    );
    expect(await screen.findByText('Order handed over to Doqto delivery.')).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'With Doqto delivery (2)' })).toBeTruthy();
    fireEvent.click(
      within(await screen.findByRole('region', { name: 'Ready to hand over (1)' })).getByRole(
        'button',
        { name: 'Mark ready for pickup' },
      ),
    );
    expect(await screen.findByRole('region', { name: 'Ready for pickup (2)' })).toBeTruthy();
  });

  it('hides the hand over button from a role without dispatch', async () => {
    setup((c) => (
      <PharmacyDispatchBoard unitId={unit} rights={ordersOnly} client={c} pollMs={60_000} />
    ));
    await screen.findByRole('region', { name: 'To pack (3)' });
    expect(screen.queryByRole('button', { name: 'Ready for Doqto delivery' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Mark packed' }).length).toBe(3);
    // Marking a pickup order ready needs only orders, not dispatch.
    expect(screen.getAllByRole('button', { name: 'Mark ready for pickup' }).length).toBe(1);
  });
});

describe('packing slip', () => {
  it('prints the items to pick for an accepted order, and nothing secret', async () => {
    setup((c) => <SlipBody unitId={unit} orderId="000000000000000000005004" client={c} />);
    expect(await screen.findByText('Packing slip')).toBeTruthy();
    expect(screen.getByText('Order PH-20261127-4804')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Print' })).toBeTruthy();
    expect(screen.getByText('Kavita Rao')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/otp|razorpay/i);
  });

  it('is not available for a new or finished order', async () => {
    setup((c) => <SlipBody unitId={unit} orderId="000000000000000000005001" client={c} />);
    expect(
      await screen.findByText('A packing slip is available once the order is accepted.'),
    ).toBeTruthy();
  });
});

describe('Hindi', () => {
  it('shows the inbox in Hindi', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PharmacyOrdersPanel
          unitId={unit}
          rights={all}
          client={createMockPharmacyOrdersClient({ delayMs: 0 })}
          localeOverride="hi"
          pollMs={60_000}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('ऑर्डर')).toBeTruthy();
    expect(await screen.findByText('आपका इंतज़ार: 3')).toBeTruthy();
  });
});
