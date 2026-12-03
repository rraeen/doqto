import { ENDPOINTS, LabBookingSchema, type LabBooking } from '@doqto/shared';
import { fireEvent, screen } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/i18n/config';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { apiError, ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabBookingSummary } from './lab-booking-summary';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => resetMockDb());
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

const id = (n: number) => String(n).padStart(24, '0');
const BID = id(500);
const booking = (over: Partial<LabBooking> = {}): LabBooking => ({
  id: BID,
  code: 'K7Q2MX',
  status: 'accepted',
  lab: { id: id(100), slug: 'city-lab', name: 'City Lab', city: 'Bareilly' },
  patientName: 'आशा वर्मा',
  items: [
    { testId: id(1), name: 'CBC', pricePaise: 30000 },
    { testId: id(2), name: 'थायरॉइड जाँच', pricePaise: 45000 },
  ],
  totalPaise: 75000,
  collection: { mode: 'home', date: '2026-12-03', window: 'morning', address: '12 Civil Lines' },
  note: null,
  rejectReason: null,
  history: [],
  reportReady: false,
  createdAt: '2026-12-02T05:00:00.000Z',
  ...over,
});

async function signIn(locale: Locale = 'en') {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
  renderWithProviders(<LabBookingSummary id={BID} />, { locale });
}
async function open(value: LabBooking, locale: Locale = 'en') {
  server.use(http.get(url(ENDPOINTS.myLabBooking(BID)), () => ok(LabBookingSchema, value)));
  await signIn(locale);
  return (await screen.findByRole('article')).textContent ?? '';
}

describe('the booking summary (LB-32)', () => {
  it('shows what was booked and says it is not a tax invoice', async () => {
    const text = await open(booking());
    for (const part of [
      'This is not a tax invoice. The lab bills you.',
      'City Lab, Bareilly',
      'K7Q2MX',
      'आशा वर्मा',
      'Accepted',
      'Home collection · 2026-12-03, Morning',
      '12 Civil Lines',
      'CBC₹300',
      'थायरॉइड जाँच₹450',
      'Total ₹750',
    ])
      expect(text).toContain(part);
    expect(text).not.toContain('Paid at the lab');
  });

  it('shows what was paid at the lab', async () => {
    const text = await open(
      booking({
        payment: {
          amountPaise: 70000,
          mode: 'cash',
          reason: 'Discount',
          paidAt: '2026-12-03T07:00:00.000Z',
        },
      }),
    );
    expect(text).toContain('Paid at the lab: ₹700');
  });

  it('opens the browser print dialog', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    await open(booking());
    fireEvent.click(screen.getByRole('button', { name: 'Save as PDF / Print' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('is in Hindi for a Hindi reader', async () => {
    const text = await open(booking(), 'hi');
    expect(text).toContain('यह टैक्स इनवॉइस नहीं है।');
    expect(screen.getByRole('button', { name: 'PDF सेव करें / प्रिंट करें' })).toBeTruthy();
  });

  it('says when the booking cannot be found', async () => {
    server.use(http.get(url(ENDPOINTS.myLabBooking(BID)), () => apiError(404, 'NOT_FOUND', 'no')));
    await signIn();
    expect(await screen.findByText('We could not find this booking.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as PDF / Print' })).toBeNull();
  });
});
