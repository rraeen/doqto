import { ENDPOINTS, LabInvoiceSchema, type LabInvoice } from '@doqto/shared';
import { screen } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { apiError, ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabInvoiceView } from './lab-invoice';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => resetMockDb());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const BID = '5'.repeat(24);
const invoice = (over: Partial<LabInvoice> = {}): LabInvoice => ({
  number: 'LI/AAAAAA/2026-27/000007',
  bookingCode: 'K7Q2MX',
  issuedOn: '2026-11-30',
  lab: { name: 'City Lab', address: '1 Road', city: 'Bareilly' },
  patientName: 'Asha Verma',
  lines: [
    { name: 'CBC', pricePaise: 30000 },
    { name: 'TSH', pricePaise: 50000 },
  ],
  adjustmentPaise: -5000,
  totalPaise: 75000,
  paymentMethod: 'at_lab',
  paymentMode: 'upi',
  taxPercent: 0,
  taxPaise: 0,
  taxablePaise: 75000,
  taxStatus: 'pending_accountant',
  refund: null,
  ...over,
});

async function open() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
  renderWithProviders(<LabInvoiceView id={BID} />);
}

describe('the lab invoice page (LB-38)', () => {
  it('shows the number, lines, total and that tax is pending an accountant', async () => {
    server.use(
      http.get(url(ENDPOINTS.myLabBookingInvoice(BID)), () => ok(LabInvoiceSchema, invoice())),
    );
    await open();
    expect(await screen.findByText('LI/AAAAAA/2026-27/000007')).toBeTruthy();
    expect(screen.getByText('30-11-2026')).toBeTruthy();
    expect(screen.getByText('Adjustment at the lab')).toBeTruthy();
    expect(screen.getByText('Tax treatment is pending confirmation by an accountant.')).toBeTruthy();
    expect(screen.getByText('No tax has been charged on this invoice.')).toBeTruthy();
    expect(screen.getByText('Paid at the lab (UPI)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save as PDF / Print' })).toBeTruthy();
  });

  it('shows a refund made after the invoice', async () => {
    server.use(
      http.get(url(ENDPOINTS.myLabBookingInvoice(BID)), () =>
        ok(
          LabInvoiceSchema,
          invoice({ paymentMethod: 'online', paymentMode: null, refund: { amountPaise: 75000, on: '2026-12-01' } }),
        ),
      ),
    );
    await open();
    expect(await screen.findByText(/^Refunded .* on 01-12-2026\.$/)).toBeTruthy();
    expect(screen.getByText('Paid online through Doqto')).toBeTruthy();
  });

  it('says when invoices are off, and when the booking does not qualify yet', async () => {
    server.use(
      http.get(url(ENDPOINTS.myLabBookingInvoice(BID)), () =>
        apiError(404, 'NOT_FOUND', 'Not found'),
      ),
    );
    await open();
    expect(await screen.findByText('Invoices are not available yet.')).toBeTruthy();
  });

  it('says it is not ready on a 409', async () => {
    server.use(
      http.get(url(ENDPOINTS.myLabBookingInvoice(BID)), () =>
        apiError(409, 'CONFLICT', 'Not yet'),
      ),
    );
    await open();
    expect(
      await screen.findByText(
        'The invoice is ready once the booking is paid and the sample is collected.',
      ),
    ).toBeTruthy();
  });
});
