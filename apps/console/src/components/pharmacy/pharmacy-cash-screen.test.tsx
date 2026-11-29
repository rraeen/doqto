import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockPharmacyCashClient } from '@/lib/api/pharmacy-cash';
import { PharmacyCashScreen } from './pharmacy-cash-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
afterEach(cleanup);

const TODAY = '2026-11-29';
function setup() {
  const client = createMockPharmacyCashClient({ delayMs: 0, today: TODAY });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PharmacyCashScreen client={client} today={TODAY} />
    </QueryClientProvider>,
  );
  return client;
}

describe('cash on delivery reconciliation', () => {
  it('shows each staff member with collected, deposited and outstanding', async () => {
    setup();
    expect(await screen.findByText('Ravi Kumar')).toBeTruthy();
    expect(screen.getByText('Sunita Devi')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Record deposit' }).length).toBe(2);
  });

  it('refuses a wrong amount, then records the exact deposit with a reference', async () => {
    const client = setup();
    await screen.findByText('Ravi Kumar');
    fireEvent.click(screen.getAllByRole('button', { name: 'Record deposit' })[0]!);
    const form = await screen
      .findByRole('group', { name: /Deposit from Ravi Kumar/ })
      .catch(() => screen.getByLabelText(/Deposit from Ravi Kumar/));
    fireEvent.change(within(form).getByLabelText(/Amount received/), { target: { value: '100' } });
    fireEvent.change(within(form).getByLabelText(/Reference/), { target: { value: 'RCPT-77' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Record deposit' }));
    expect(await screen.findByText(/must be exactly/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/Amount received/), { target: { value: '540' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Record deposit' }));
    expect(await screen.findByText('Deposit recorded.')).toBeTruthy();
    const day = await client.day(TODAY);
    expect(day.rows[0]!.outstandingPaise).toBe(0);
    await waitFor(() => expect(screen.getByText('Ref RCPT-77')).toBeTruthy());
    await expect(
      client.deposit({
        staffId: day.rows[0]!.staffId,
        date: TODAY,
        amountPaise: 54000,
        reference: 'RCPT-78',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
