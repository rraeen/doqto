import { readFileSync } from 'node:fs';
import { ApiError } from '@doqto/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockPharmacyDeliveryClient } from '@/lib/api/pharmacy-delivery';
import { PharmacyDeliveryDetail } from './pharmacy-delivery-detail';
import { PharmacyDeliveryQueue, sheetHref } from './pharmacy-delivery-queue';
import { parseSheetIds } from '@/lib/api/pharmacy-delivery-logic';
import { PharmacyDeliverySheet } from './pharmacy-delivery-sheet';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const NOW = new Date(2026, 10, 28, 12, 0, 0);
const oid = (n: number) => (n + 0x7000).toString(16).padStart(24, '0');
// The mock's seed, in order: 1 unpaid, 2 new, 3 accepted, 4 packed, 5 to 8 handed over (5 oldest),
// 9 on the way, 10 on the way with a locked code, 11 delivered today, 12 delivered earlier, 13 cancelled, 14 cash on delivery on the way.
const ID = {
  unpaid: oid(1),
  placed: oid(2),
  accepted: oid(3),
  packed: oid(4),
  oldest: oid(5),
  dispatched2: oid(6),
  onway: oid(9),
  locked: oid(10),
  deliveredToday: oid(11),
  deliveredOld: oid(12),
  cancelled: oid(13),
  cod: oid(14),
};

afterEach(cleanup);

const makeClient = () => createMockPharmacyDeliveryClient({ delayMs: 0, now: () => NOW });
type Client = ReturnType<typeof makeClient>;

function setup(ui: (c: Client) => React.ReactElement, client = makeClient()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{ui(client)}</QueryClientProvider>);
  return client;
}
const queue = (c: Client) => <PharmacyDeliveryQueue client={c} nowOverride={NOW} pollMs={60_000} />;
const detail = (id: string) => (c: Client) => (
  <PharmacyDeliveryDetail orderId={id} client={c} nowOverride={NOW} pollMs={60_000} />
);
const numberOf = (n: number) => `PH-20261128-${5100 + n}`;
const names = () =>
  screen
    .queryAllByRole('link')
    .map((a) => a.getAttribute('aria-label') ?? '')
    .filter((l) => l.startsWith('pharmacyDelivery.open'));

describe('the delivery queue', () => {
  it('lists the handed over orders oldest first, with shop, PIN code, phone and how long they wait', async () => {
    setup(queue);
    await screen.findByText(numberOf(5));
    expect(names().map((l) => /PH-\d+-(\d+)/.exec(l)![1])).toEqual([
      '5105',
      '5106',
      '5107',
      '5108',
    ]);
    expect(screen.getAllByText(/pharmacyDelivery\.pin/).length).toBe(4);
    const call = screen.getAllByRole('link', { name: /pharmacyDelivery\.callLabel/ });
    expect(call[0]?.getAttribute('href')).toMatch(/^tel:\+91/);
    expect(call[0]?.className).toMatch(/min-h-11/);
    // The oldest has waited 95 minutes: late.
    expect(screen.getAllByText('pharmacyDelivery.late').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/pharmacyDelivery\.waiting/).length).toBe(4);
  });

  it("has a tab for the orders on the way, for today's deliveries, and for locked codes", async () => {
    setup(queue);
    await screen.findByText(numberOf(5));
    fireEvent.click(screen.getByRole('tab', { name: 'pharmacyDelivery.tabOnway' }));
    await screen.findByText(numberOf(9));
    expect(names().length).toBe(3);

    fireEvent.click(screen.getByRole('tab', { name: 'pharmacyDelivery.tabDelivered' }));
    await screen.findByText(numberOf(11));
    expect(screen.queryByText(numberOf(12))).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'pharmacyDelivery.tabProblems' }));
    await screen.findByText(numberOf(10));
    expect(screen.queryByText(numberOf(9))).toBeNull();
  });

  it('searches every order for support, and marks an unpaid one', async () => {
    setup(queue);
    await screen.findByText(numberOf(5));
    fireEvent.click(screen.getByRole('tab', { name: 'pharmacyDelivery.tabAll' }));
    await screen.findByText(numberOf(1));
    expect(screen.getByText('pharmacyDelivery.notPaid')).toBeTruthy();
    expect(names().length).toBe(14);
    fireEvent.change(screen.getByLabelText('pharmacyDelivery.search'), {
      target: { value: '5101' },
    });
    await waitFor(() => expect(screen.queryByText(numberOf(2))).toBeNull(), { timeout: 2000 });
    expect(await screen.findByText(numberOf(1))).toBeTruthy();
    fireEvent.change(screen.getByLabelText('pharmacyDelivery.search'), {
      target: { value: 'zzzz' },
    });
    expect(
      await screen.findByText('pharmacyDelivery.emptyAll', {}, { timeout: 2000 }),
    ).toBeTruthy();
  });

  it('prints a sheet for the orders that are ticked, and only then', async () => {
    setup(queue);
    await screen.findByText(numberOf(5));
    const print = screen.getByRole('link', { name: /pharmacyDelivery\.printSheet/ });
    expect(print.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByLabelText(`pharmacyDelivery.select {"number":"${numberOf(5)}"}`));
    fireEvent.click(screen.getByLabelText(`pharmacyDelivery.select {"number":"${numberOf(7)}"}`));
    const ready = screen.getByRole('link', { name: /pharmacyDelivery\.printSheet/ });
    expect(ready.getAttribute('aria-disabled')).toBe('false');
    expect(ready.getAttribute('href')).toBe(sheetHref([ID.oldest, oid(7)]));
    expect(ready.getAttribute('href')).toBe(
      `/admin/pharmacy-orders/sheet?ids=${ID.oldest},${oid(7)}`,
    );
  });

  it('shows the empty state for a tab and an error with a way to try again', async () => {
    setup(queue, createMockPharmacyDeliveryClient({ delayMs: 0, empty: true }));
    expect(await screen.findByText('pharmacyDelivery.emptyCollect')).toBeTruthy();
    cleanup();
    const bad = makeClient();
    bad.list = vi.fn().mockRejectedValue(new Error('down'));
    setup(queue, bad);
    expect(await screen.findByText(/pharmacyDelivery\.error/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'pharmacyDelivery.retry' })).toBeTruthy();
  });

  it('polls', async () => {
    const client = makeClient();
    const spy = vi.spyOn(client, 'list');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PharmacyDeliveryQueue client={client} nowOverride={NOW} pollMs={50} />
      </QueryClientProvider>,
    );
    await screen.findByText(numberOf(5));
    const before = spy.mock.calls.length;
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before + 1), {
      timeout: 2000,
    });
  });
});

describe('an order, for the delivery staff', () => {
  const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);

  it.each([
    ['dispatched', ID.oldest, ['pharmacyDelivery.start', 'pharmacyDelivery.cancel']],
    ['on the way', ID.onway, ['pharmacyDelivery.cancel', 'pharmacyDelivery.deliver']],
    ['locked code', ID.locked, ['pharmacyDelivery.unlock', 'pharmacyDelivery.cancel']],
    ['packed', ID.packed, ['pharmacyDelivery.cancel']],
    ['new', ID.placed, ['pharmacyDelivery.cancel']],
    ['unpaid', ID.unpaid, []],
    ['delivered', ID.deliveredToday, []],
    ['cancelled', ID.cancelled, []],
  ])('%s shows exactly the right buttons', async (_label, id, expected) => {
    setup(detail(id));
    await screen.findByText(/pharmacyDelivery\.detailTitle/);
    const shown = buttons().filter((b) => b && b !== 'pharmacyDelivery.back');
    expect([...shown].sort()).toEqual([...expected].sort());
  });

  it('keeps the phone hidden until Show, and the timeline names who received it (SP-02)', async () => {
    const client = makeClient();
    const base = await client.get(ID.deliveredToday);
    const masked = {
      ...base,
      patientPhone: '+91******3210',
      address: base.address ? { ...base.address, line1: '***', line2: null } : null,
      deliveredTo: { receivedBy: 'Meena', relation: 'family' as const, note: 'At the door' },
    };
    const get = vi.fn(async (_id: string, reveal?: { phone?: boolean }) =>
      reveal?.phone ? { ...masked, patientPhone: base.patientPhone } : masked,
    );
    client.get = get;
    setup(detail(ID.deliveredToday), client);
    expect(await screen.findByText('+91******3210')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'pharmacyDelivery.showPhone' })).toBeTruthy();
    expect(screen.getAllByText(/pharmacyDelivery\.handoverTitle/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Meena/).length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.showPhone' }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(ID.deliveredToday, expect.objectContaining({ phone: true })),
    );
    expect(await screen.findByText(base.patientPhone)).toBeTruthy();
    expect(screen.queryByText('+91******3210')).toBeNull();
  });

  it('shows where to collect, where to deliver, the phones, the items and the history; no code anywhere', async () => {
    setup(detail(ID.onway));
    await screen.findByText(/pharmacyDelivery\.detailTitle/);
    expect(screen.getByText('pharmacyDelivery.collectFrom')).toBeTruthy();
    expect(screen.getByText('pharmacyDelivery.deliverTo')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /callLabel/ }).length).toBe(2);
    expect(screen.getByText('Paracetamol 500 mg')).toBeTruthy();
    expect(screen.getByText('pharmacyDelivery.history')).toBeTruthy();
    expect(document.body.textContent).not.toContain('123456');
  });

  it('shows the support picture: attempts, refunds, ledger and invoice', async () => {
    const client = makeClient();
    const base = await client.get(ID.deliveredToday);
    client.get = () =>
      Promise.resolve({
        ...base,
        support: {
          paymentAttempts: 2,
          paidPaise: 7000,
          refunds: [
            { amountPaise: 1000, status: 'processed', reason: 'damaged', at: NOW.toISOString() },
          ],
          ledger: [{ type: 'sale', amountPaise: 4000, at: NOW.toISOString() }],
          invoiceNumber: 'INV-77',
        },
      });
    setup(detail(ID.deliveredToday), client);
    await screen.findByText('pharmacyDelivery.supportTitle');
    expect(screen.getByText(/supportInvoice/)).toBeTruthy();
    expect(screen.getAllByText(/supportRefund/).length).toBeGreaterThan(1);
    expect(screen.getByText(/supportLedgerRow/)).toBeTruthy();
  });

  it('marks an unpaid order as not paid and offers nothing', async () => {
    setup(detail(ID.unpaid));
    await screen.findByText(/pharmacyDelivery\.detailTitle/);
    expect(screen.getAllByText('pharmacyDelivery.notPaid').length).toBeGreaterThan(0);
    expect(screen.getByText('pharmacyDelivery.notPaidNote')).toBeTruthy();
  });

  it('starts the delivery, and then asks for the code', async () => {
    setup(detail(ID.oldest));
    fireEvent.click(await screen.findByRole('button', { name: 'pharmacyDelivery.start' }));
    expect(await screen.findByText('pharmacyDelivery.startDone')).toBeTruthy();
    expect(await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'pharmacyDelivery.start' })).toBeNull();
  });

  it('checks the code format before it sends, and cleans what is typed', async () => {
    const client = setup(detail(ID.onway));
    const input = (await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)) as HTMLInputElement;
    const spy = vi.spyOn(client, 'deliver');
    fireEvent.change(input, { target: { value: '12 ab 3456789' } });
    expect(input.value).toBe('123456');
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.otpFormat')).toBeTruthy();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.otpEmpty')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('inputmode')).toBe('numeric');
  });

  it('asks for the exact cash on a cash on delivery order before it delivers', async () => {
    const client = setup(detail(ID.cod));
    expect(await screen.findByTestId('collect-cash')).toBeTruthy();
    const input = (await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)) as HTMLInputElement;
    const cash = screen.getByLabelText(/Cash collected/) as HTMLInputElement;
    const spy = vi.spyOn(client, 'deliver');
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText(/must be exactly/)).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    const due = (await client.get(ID.cod)).cod!.amountDuePaise;
    fireEvent.change(cash, { target: { value: String(due / 100) } });
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.deliveredDone')).toBeTruthy();
    expect(spy).toHaveBeenCalledWith(ID.cod, '123456', due, undefined);
    expect((await client.get(ID.cod)).cod!.cashStatus).toBe('collected');
  });

  it('delivers with the right code, and the box is empty afterwards', async () => {
    const client = setup(detail(ID.onway));
    const input = (await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.deliveredDone')).toBeTruthy();
    expect((await client.get(ID.onway)).status).toBe('delivered');
    await waitFor(() => expect(screen.queryByLabelText(/pharmacyDelivery\.otpLabel/)).toBeNull());
    expect(document.body.textContent).not.toContain('123456');
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual(
      ['pharmacyDelivery.back'].slice(1),
    );
  });

  it('has optional handover inputs; delivering works with them empty (DL-01)', async () => {
    const client = setup(detail(ID.onway));
    const spy = vi.spyOn(client, 'deliver');
    expect(await screen.findByLabelText(/pharmacyDelivery\.receivedByLabel/)).toBeTruthy();
    expect(screen.getByLabelText(/pharmacyDelivery\.relationLabel/)).toBeTruthy();
    expect(screen.getByLabelText(/pharmacyDelivery\.handoverNoteLabel/)).toBeTruthy();
    const input = screen.getByLabelText(/pharmacyDelivery\.otpLabel/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.deliveredDone')).toBeTruthy();
    expect(spy).toHaveBeenCalledWith(ID.onway, '123456', undefined, undefined);
    expect((await client.get(ID.onway)).deliveredTo ?? null).toBeNull();
  });

  it('sends the handover to the client and shows it on the delivered order (DL-01)', async () => {
    const client = setup(detail(ID.onway));
    const spy = vi.spyOn(client, 'deliver');
    fireEvent.change(await screen.findByLabelText(/pharmacyDelivery\.receivedByLabel/), {
      target: { value: 'Ramesh' },
    });
    fireEvent.change(screen.getByLabelText(/pharmacyDelivery\.relationLabel/), {
      target: { value: 'neighbour' },
    });
    fireEvent.change(screen.getByLabelText(/pharmacyDelivery\.handoverNoteLabel/), {
      target: { value: 'Left with guard' },
    });
    fireEvent.change(screen.getByLabelText(/pharmacyDelivery\.otpLabel/), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.deliveredDone')).toBeTruthy();
    expect(spy).toHaveBeenCalledWith(ID.onway, '123456', undefined, {
      receivedBy: 'Ramesh',
      relation: 'neighbour',
      note: 'Left with guard',
    });
    const box = await screen.findByTestId('handover');
    expect(box.textContent).toContain('Ramesh');
    expect(box.textContent).toContain('pharmacyDelivery.relation_neighbour');
    expect(box.textContent).toContain('Left with guard');
    expect(box.textContent).toContain('pharmacyDelivery.deliveredBy');
    expect(box.textContent).toContain('Dev');
    expect(box.textContent).toContain('pharmacyDelivery.deliveredAt');
  });

  it('blocks submit with an error when a phone number is typed in the handover (DL-01)', async () => {
    const client = setup(detail(ID.onway));
    const spy = vi.spyOn(client, 'deliver');
    fireEvent.change(await screen.findByLabelText(/pharmacyDelivery\.receivedByLabel/), {
      target: { value: 'call 98765 43210' },
    });
    fireEvent.change(screen.getByLabelText(/pharmacyDelivery\.otpLabel/), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.handoverNoPhone')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    expect((await client.get(ID.onway)).status).toBe('out_for_delivery');
  });

  it('a wrong code shows the tries left, empties the box, and the fifth locks the order until it is unlocked', async () => {
    const client = setup(detail(ID.onway));
    const input = (await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)) as HTMLInputElement;
    const tryCode = async (code: string) => {
      fireEvent.change(input, { target: { value: code } });
      fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    };
    await tryCode('000000');
    expect(await screen.findByText('pharmacyDelivery.otpWrong {"n":4}')).toBeTruthy();
    expect(input.value).toBe('');
    for (const left of [3, 2, 1]) {
      await tryCode('000000');
      expect(await screen.findByText(`pharmacyDelivery.otpWrong {"n":${left}}`)).toBeTruthy();
    }
    await tryCode('000000');
    expect(await screen.findByText('pharmacyDelivery.otpWrongLast')).toBeTruthy();

    // The order is locked now: no code box, a lock notice, and an unlock button.
    expect(await screen.findByText('pharmacyDelivery.otpLockedTitle')).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(/pharmacyDelivery\.otpLabel/)).toBeNull());
    expect((await client.get(ID.onway)).otpAttemptsLeft).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.unlock' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'pharmacyDelivery.confirmUnlock' }));
    expect(await within(dialog).findByText('pharmacyDelivery.reasonShort')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('pharmacyDelivery.reasonLabel'), {
      target: { value: 'Patient at the door, mistyped' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'pharmacyDelivery.confirmUnlock' }));
    expect(await screen.findByText('pharmacyDelivery.unlockedDone')).toBeTruthy();

    const again = (await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)) as HTMLInputElement;
    fireEvent.change(again, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyDelivery.deliver' }));
    expect(await screen.findByText('pharmacyDelivery.deliveredDone')).toBeTruthy();
  });

  it('opens a locked order with the notice and no code box', async () => {
    setup(detail(ID.locked));
    expect(await screen.findByText('pharmacyDelivery.otpLockedTitle')).toBeTruthy();
    expect(screen.getByText('pharmacyDelivery.otpLockedBody')).toBeTruthy();
    expect(screen.queryByLabelText(/pharmacyDelivery\.otpLabel/)).toBeNull();
  });

  it('cancels with a reason after saying what happens, and the order is cancelled', async () => {
    const client = setup(detail(ID.packed));
    fireEvent.click(await screen.findByRole('button', { name: 'pharmacyDelivery.cancel' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('pharmacyDelivery.cancelHint')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'pharmacyDelivery.confirmCancel' }));
    expect(await within(dialog).findByText('pharmacyDelivery.reasonShort')).toBeTruthy();
    expect((await client.get(ID.packed)).status).toBe('packed');
    fireEvent.change(within(dialog).getByLabelText('pharmacyDelivery.reasonLabel'), {
      target: { value: 'Shop closed for the day' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'pharmacyDelivery.confirmCancel' }));
    expect(await screen.findByText('pharmacyDelivery.cancelledDone')).toBeTruthy();
    expect((await client.get(ID.packed)).status).toBe('cancelled');
  });

  it('shows the latest state when someone else moved the order first', async () => {
    const client = setup(detail(ID.oldest));
    const button = await screen.findByRole('button', { name: 'pharmacyDelivery.start' });
    // Another person starts it in the meantime.
    await client.start(ID.oldest);
    fireEvent.click(button);
    expect(await screen.findByText('pharmacyDelivery.conflict')).toBeTruthy();
    expect(await screen.findByLabelText(/pharmacyDelivery\.otpLabel/)).toBeTruthy();
  });

  it('says so to someone who is not Doqto staff, and when the order is unknown', async () => {
    const client = makeClient();
    client.get = vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x', {}));
    setup(detail(ID.oldest), client);
    expect(await screen.findByText(/pharmacyDelivery\.forbidden/)).toBeTruthy();
    cleanup();
    setup(detail('f'.repeat(24)));
    expect(await screen.findByText(/pharmacyDelivery\.notFound/)).toBeTruthy();
  });

  it('refuses an action with a message when a move is forbidden', async () => {
    const client = setup(detail(ID.oldest));
    client.start = vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x', {}));
    fireEvent.click(await screen.findByRole('button', { name: 'pharmacyDelivery.start' }));
    expect(await screen.findByText('pharmacyDelivery.forbidden')).toBeTruthy();
  });

  it('gives every button a tap target of at least 44 px', async () => {
    setup(detail(ID.onway));
    await screen.findByText(/pharmacyDelivery\.detailTitle/);
    const buttons = screen.getAllByRole('button').filter((b) => b.textContent !== 'x');
    for (const b of buttons) expect(b.className).toMatch(/min-h-11|min-h-12/);
  });
});

describe('the printable delivery sheet', () => {
  it('reads only well formed ids, once each, up to a limit', () => {
    expect(parseSheetIds(`${ID.oldest},bad,${ID.oldest},${ID.dispatched2}`)).toEqual([
      ID.oldest,
      ID.dispatched2,
    ]);
    expect(parseSheetIds(undefined)).toEqual([]);
    expect(parseSheetIds(Array.from({ length: 80 }, (_, i) => oid(i + 100)).join(',')).length).toBe(
      50,
    );
  });

  it('lists the chosen orders oldest first with collect and deliver addresses, phones and items', async () => {
    setup((c) => (
      <PharmacyDeliverySheet ids={[ID.dispatched2, ID.oldest]} client={c} printedAt={NOW} />
    ));
    expect(await screen.findByText('pharmacyDelivery.sheetTitle')).toBeTruthy();
    const items = screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('PH-'));
    expect(items.map((li) => /PH-\d+-(\d+)/.exec(li.textContent!)![1])).toEqual(['5105', '5106']);
    expect(screen.getAllByText('pharmacyDelivery.sheetFrom').length).toBe(2);
    expect(screen.getAllByText('pharmacyDelivery.sheetTo').length).toBe(2);
    expect(screen.getByRole('button', { name: 'pharmacyDelivery.sheetPrint' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\b123456\b/);
  });

  it('flags an order that is not ready to collect, and says so when nothing is chosen', async () => {
    setup((c) => <PharmacyDeliverySheet ids={[ID.packed]} client={c} printedAt={NOW} />);
    expect(await screen.findByText('pharmacyDelivery.sheetNotReady')).toBeTruthy();
    cleanup();
    setup((c) => <PharmacyDeliverySheet ids={[]} client={c} printedAt={NOW} />);
    expect(screen.getByText('pharmacyDelivery.sheetNone')).toBeTruthy();
  });
});

describe('print sheet page (AD-08)', () => {
  // The page runs on the server: it may not call a function exported by a client module.
  it('reads the ids with a function from a module that also runs on the server', () => {
    const read = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, 'utf8');
    expect(read('app/(app)/admin/pharmacy-orders/sheet/page.tsx')).toMatch(
      /parseSheetIds \} from '@\/lib\/api\/pharmacy-delivery-logic'/,
    );
    expect(read('lib/api/pharmacy-delivery-logic.ts')).not.toContain("'use client'");
  });
});
