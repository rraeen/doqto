import {
  ENDPOINTS,
  HealthRecordSchema,
  LabBookingSchema,
  LabProfileSchema,
  LabReportAccessListSchema,
  LabReportLinkSchema,
  type LabBooking,
  type LabProfile,
  weekdayOf,
} from '@doqto/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { apiError, ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabBookingDetails } from './lab-booking-details';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast }));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const id = (n: number) => String(n).padStart(24, '0');
const BID = id(500);
const booking = (over: Partial<LabBooking> = {}): LabBooking => ({
  id: BID,
  code: 'K7Q2MX',
  status: 'accepted',
  lab: { id: id(100), slug: 'city-lab', name: 'City Lab', city: 'Bareilly' },
  patientName: 'Asha Verma',
  items: [{ testId: id(1), name: 'CBC', pricePaise: 30000 }],
  totalPaise: 30000,
  collection: { mode: 'lab', date: '2026-12-03', window: 'morning', address: null },
  note: null,
  rejectReason: null,
  history: [],
  reportReady: false,
  createdAt: '2026-12-02T05:00:00.000Z',
  ...over,
});
const report = () => booking({ status: 'report_ready', reportReady: true });

/** A day `n` days from today in India, so the tests do not go stale. */
const day = (n: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const lab = (over: Partial<LabProfile> = {}): LabProfile => ({
  id: id(100),
  slug: 'city-lab',
  name: 'City Lab',
  city: 'Bareilly',
  nablAccredited: true,
  homeCollection: true,
  turnaroundHours: 24,
  testCount: 0,
  matchedTests: [],
  address: '1 Civil Lines',
  phone: null,
  about: null,
  photoUrl: null,
  hours: [],
  closedDates: [],
  homePins: [],
  capacity: { morning: null, afternoon: null, evening: null },
  noticeHours: 0,
  acceptingRequests: true,
  catalogue: { categories: [], tests: [] },
  ...over,
});
const serveLab = (over: Partial<LabProfile> = {}) =>
  server.use(http.get(url(ENDPOINTS.labs.one('city-lab')), () => ok(LabProfileSchema, lab(over))));

/** Serves one booking; the returned function changes what the server holds after an action. */
function serve(initial: LabBooking) {
  let current = initial;
  serveLab();
  server.use(
    http.get(url(ENDPOINTS.myLabBooking(BID)), () => ok(LabBookingSchema, current)),
    http.get(url(ENDPOINTS.myLabBookingAccess(BID)), () =>
      ok(LabReportAccessListSchema, { items: [] }),
    ),
  );
  return (next: LabBooking) => {
    current = next;
    return ok(LabBookingSchema, next);
  };
}
async function open() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
  renderWithProviders(<LabBookingDetails id={BID} />);
  await screen.findByText('Show this code at the lab: K7Q2MX');
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const inSheet = async (name: string) =>
  // The sheet's close icon can carry the same label; the last one is the footer button.
  fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name }).at(-1)!);

describe('cancelling a lab booking', () => {
  const cancelUrl = url(ENDPOINTS.myLabBookingCancel(BID));

  it('asks first, then cancels and removes the actions', async () => {
    const save = serve(booking());
    let calls = 0;
    server.use(
      http.post(cancelUrl, () => {
        calls += 1;
        return save(booking({ status: 'cancelled_by_patient' }));
      }),
    );
    await open();
    click('Cancel request');
    await screen.findByRole('dialog');
    expect(calls).toBe(0);
    await inSheet('Yes, cancel');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Request cancelled.'));
    expect(calls).toBe(1);
    expect(await screen.findByText('Cancelled')).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull(),
    );
  });

  it('does nothing when the person keeps it', async () => {
    serve(booking());
    let calls = 0;
    server.use(
      http.post(cancelUrl, () => {
        calls += 1;
        return apiError(409, 'CONFLICT', 'no');
      }),
    );
    await open();
    click('Cancel request');
    await inSheet('Keep it');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls).toBe(0);
  });

  it('says when it can no longer be cancelled', async () => {
    serve(booking());
    server.use(http.post(cancelUrl, () => apiError(409, 'CONFLICT', 'no')));
    await open();
    click('Cancel request');
    await inSheet('Yes, cancel');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'This can no longer be cancelled here. Contact the lab.',
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers neither cancel nor change once the sample is collected', async () => {
    serve(booking({ status: 'sample_collected' }));
    await open();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send the new time' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download report' })).toBeNull();
  });
});

describe('the lab report', () => {
  const linkUrl = url(ENDPOINTS.myLabBookingReport(BID));
  const recordsUrl = url(ENDPOINTS.myLabBookingToRecords(BID));

  it('downloads the file from the short-lived link', async () => {
    serve(report());
    server.use(
      http.get(linkUrl, () =>
        ok(LabReportLinkSchema, {
          url: 'https://api.example.com/api/v1/demo-storage/r.pdf?sig=abc',
          expiresAt: '2026-12-02T05:05:00.000Z',
          fileName: 'lab-report-K7Q2MX.pdf',
        }),
      ),
    );
    const clicked: [string | null, string][] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push([this.getAttribute('href'), this.download]);
    });
    await open();
    click('Download report');
    await waitFor(() =>
      expect(clicked).toEqual([['/api/v1/demo-storage/r.pdf?sig=abc', 'lab-report-K7Q2MX.pdf']]),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says when the report cannot be fetched', async () => {
    serve(report());
    server.use(http.get(linkUrl, () => apiError(404, 'NOT_FOUND', 'no')));
    await open();
    click('Download report');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('The report is not available right now.'),
    );
  });

  it('saves a copy to Records', async () => {
    serve(report());
    let calls = 0;
    server.use(
      http.post(recordsUrl, () => {
        calls += 1;
        return ok(HealthRecordSchema, {
          id: id(900),
          kind: 'lab',
          visitType: 'OP',
          title: 'CBC report',
          doctorName: 'City Lab',
          facility: 'City Lab',
          date: '2026-12-02',
          status: 'completed',
          appointmentId: null,
          source: 'lab',
          labBookingId: BID,
          file: { name: 'r.pdf', contentType: 'application/pdf', sizeBytes: 10 },
          createdAt: '2026-12-02T05:00:00.000Z',
        });
      }),
    );
    await open();
    expect(screen.getByRole('link', { name: 'Open Records' }).getAttribute('href')).toBe('/records');
    click('Save a copy in my Records');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved in your Records.'));
    expect(calls).toBe(1);
  });

  it('says when saving to Records fails', async () => {
    serve(report());
    server.use(http.post(recordsUrl, () => apiError(500, 'INTERNAL', 'no')));
    await open();
    click('Save a copy in my Records');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not save to Records. Please try again.'),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('changing the day or time of day', () => {
  const moveUrl = url(ENDPOINTS.myLabBookingReschedule(BID));
  const choose = (date: string, window: string) => {
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: date } });
    fireEvent.change(screen.getByLabelText('Time of day'), { target: { value: window } });
  };

  it('sends the new day and window and shows what it replaced', async () => {
    const save = serve(booking());
    const sent: unknown[] = [];
    server.use(
      http.post(moveUrl, async ({ request }) => {
        sent.push(await request.json());
        return save(
          booking({
            status: 'requested',
            collection: { mode: 'lab', date: day(10), window: 'evening', address: null },
            history: [
              {
                status: 'requested',
                at: '2026-12-02T06:00:00.000Z',
                date: '2026-12-03',
                window: 'morning',
              },
            ],
          }),
        );
      }),
    );
    await open();
    choose(day(10), 'evening');
    click('Send the new time');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Sent to the lab again.'));
    expect(sent).toEqual([{ date: day(10), window: 'evening' }]);
    expect(await screen.findByText(new RegExp(`${day(10)}, Evening`))).toBeTruthy();
    expect(screen.getByText('Was 2026-12-03, Morning')).toBeTruthy();
  });

  it('does not send without a day', async () => {
    serve(booking());
    await open();
    // No POST handler: an attempt to send would be an unhandled request.
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '' } });
    fireEvent.submit(screen.getByLabelText('Day').closest('form')!);
    expect(toast.error).toHaveBeenCalledWith('That time could not be saved.');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says when the server refuses without a known reason', async () => {
    serve(booking());
    server.use(http.post(moveUrl, () => apiError(500, 'INTERNAL', 'no')));
    await open();
    choose(day(10), 'afternoon');
    click('Send the new time');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That time could not be saved.'));
    expect(toast.success).not.toHaveBeenCalled();
  });

  const current = (over: Partial<LabBooking['collection']> = {}) =>
    booking({ collection: { mode: 'lab', date: day(5), window: 'evening', address: null, ...over } });
  const dayInput = () => screen.getByLabelText<HTMLInputElement>('Day');
  const windows = () =>
    within(screen.getByLabelText('Time of day'))
      .queryAllByRole<HTMLOptionElement>('option')
      .map((o) => o.value);
  const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send the new time' });

  it('starts from the current day and window', async () => {
    serve(current());
    await open();
    expect(dayInput().value).toBe(day(5));
    expect(screen.getByLabelText<HTMLSelectElement>('Time of day').value).toBe('evening');
    expect(dayInput().min).toBe(day(0));
    expect(dayInput().max).toBe(day(30));
  });

  it('offers only the windows inside the lab hours that day', async () => {
    serve(current());
    serveLab({ hours: [{ day: weekdayOf(day(5)), start: '12:00', end: '20:00' }] });
    await open();
    await waitFor(() => expect(windows()).toEqual(['afternoon', 'evening']));
    fireEvent.change(dayInput(), { target: { value: day(6) } });
    expect(windows()).toEqual([]);
    expect(screen.getByText('The lab is not open in that part of the day.')).toBeTruthy();
    expect(send().disabled).toBe(true);
  });

  it('offers nothing on a closed date', async () => {
    serve(current());
    serveLab({ closedDates: [day(8)] });
    await open();
    fireEvent.change(dayInput(), { target: { value: day(8) } });
    expect(await screen.findByText('The lab is closed that day.')).toBeTruthy();
    expect(windows()).toEqual([]);
    expect(send().disabled).toBe(true);
  });

  it('leaves out windows inside the notice time', async () => {
    serve(current());
    serveLab({ noticeHours: 72 });
    await open();
    fireEvent.change(dayInput(), { target: { value: day(1) } });
    expect(
      await screen.findByText('Choose a time at least 72 hours before the window starts.'),
    ).toBeTruthy();
    expect(windows()).toEqual([]);
    expect(send().disabled).toBe(true);
  });

  it('says a paused lab is not taking requests', async () => {
    serve(current());
    serveLab({ acceptingRequests: false });
    await open();
    expect(await screen.findByText('This lab is not taking new requests.')).toBeTruthy();
    expect(send().disabled).toBe(true);
  });

  const refusal = (path: string, message: string) =>
    apiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', { issues: [{ path, message }] });
  it.each([
    ['date', 'This lab is not taking new requests', 'This lab is not taking new requests.'],
    ['date', 'The lab is closed that day', 'The lab is closed that day.'],
    ['window', 'The lab is not open in that part of the day', 'The lab is not open in that part of the day.'],
    ['window', 'Book at least 4 hours before the window starts', 'Choose a time at least 4 hours before the window starts.'],
    ['window', 'That time is fully booked', 'That time is fully booked. Choose another.'],
    ['address', 'Home collection is only inside the PIN codes this lab serves', 'Your address is outside the PIN codes this lab serves for home collection.'],
    ['mode', 'Home collection is not available', 'This lab no longer offers home collection.'],
    ['date', 'Pick a day in the next 30 days', 'Pick a day in the next 30 days.'],
  ])('shows why the server refused (%s: %s)', async (path, message, shown) => {
    serve(current());
    server.use(http.post(moveUrl, () => refusal(path, message)));
    await open();
    click('Send the new time');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(shown));
    expect((await screen.findByRole('alert')).textContent).toBe(shown);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says when the booking can no longer be moved', async () => {
    serve(current());
    server.use(http.post(moveUrl, () => apiError(409, 'CONFLICT', 'no')));
    await open();
    click('Send the new time');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('This booking can no longer be moved. Contact the lab.'),
    );
  });
});

describe('paying at the lab', () => {
  it('shows what was paid once the lab records it', async () => {
    serve(
      booking({
        payment: {
          amountPaise: 25000,
          mode: 'upi',
          reason: 'Discount',
          paidAt: '2026-12-02T07:00:00.000Z',
        },
      }),
    );
    await open();
    expect(screen.getByText(/^Paid at the lab: ₹\s?250/)).toBeTruthy();
    expect(screen.queryByText('You pay at the lab. Nothing is charged online.')).toBeNull();
  });

  it('says payment is at the lab while none is recorded', async () => {
    serve(booking({ payment: null }));
    await open();
    expect(screen.getByText('You pay at the lab. Nothing is charged online.')).toBeTruthy();
    expect(screen.queryByText(/^Paid at the lab:/)).toBeNull();
  });
});

describe('paying online (LB-35)', () => {
  const waiting = () =>
    booking({
      status: 'payment_pending',
      paymentMethod: 'online',
      onlinePayment: {
        status: 'pending',
        amountPaise: 30000,
        paidAt: null,
        payBy: '2026-12-02T05:15:00.000Z',
        checkout: { provider: 'demo', orderId: 'demo_order_1', amount: 30000, currency: 'INR', keyId: null },
      },
    });

  it('a booking waiting for payment is paid with the demo button and goes to the lab', async () => {
    const set = serve(waiting());
    let paid = 0;
    server.use(
      http.post(url(ENDPOINTS.myLabBookingPayDemo(BID)), () => {
        paid += 1;
        return set(
          booking({
            status: 'requested',
            paymentMethod: 'online',
            onlinePayment: {
              status: 'paid',
              amountPaise: 30000,
              paidAt: '2026-12-02T05:01:00.000Z',
              payBy: null,
              checkout: null,
            },
          }),
        );
      }),
    );
    await open();
    expect(screen.getByText('Waiting for payment')).toBeTruthy();
    expect(screen.queryByText('You pay at the lab. Nothing is charged online.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Pay / }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Paid. Your request has gone to the lab.'));
    expect(paid).toBe(1);
    await screen.findByText(/^Paid online:/);
  });

  it('an unpaid booking that closed says the payment was not completed in time', async () => {
    serve({ ...waiting(), status: 'expired', onlinePayment: { ...waiting().onlinePayment!, payBy: null, checkout: null } });
    await open();
    expect(screen.getByText('The payment was not completed in time, so this booking closed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay / })).toBeNull();
  });
});

describe('the booking summary link (LB-32)', () => {
  it('leads to the printable summary', async () => {
    serve(booking());
    await open();
    expect(screen.getByRole('link', { name: 'Booking summary' }).getAttribute('href')).toBe(
      `/lab-bookings/${BID}/summary`,
    );
  });
});
