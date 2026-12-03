import {
  CreateLabBookingRequestSchema,
  ENDPOINTS,
  LabBookingSchema,
  LabProfileSchema,
  type LabProfile as LabProfileData,
} from '@doqto/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { apiError, ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabProfile } from './lab-profile';

const push = vi.fn();
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast }));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  push.mockClear();
  toast.success.mockClear();
  search = new URLSearchParams();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const id = (n: number) => String(n).padStart(24, '0');
const labTest = (n: number, name: string, homeCollection = true) => ({
  id: id(n),
  name,
  categoryId: null,
  categoryName: null,
  pricePaise: 30000,
  sampleType: null,
  preparation: null,
  turnaroundHours: null,
  homeCollection,
  active: true,
});
const lab = (over: Partial<LabProfileData> = {}): LabProfileData => ({
  id: id(100),
  slug: 'city-lab',
  name: 'City Lab',
  city: 'Bareilly',
  nablAccredited: true,
  homeCollection: true,
  turnaroundHours: 24,
  testCount: 2,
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
  catalogue: { categories: [], tests: [labTest(1, 'CBC'), labTest(2, 'X-Ray chest', false)] },
  ...over,
});
const booking = {
  id: id(500),
  code: 'K7Q2MX',
  status: 'requested' as const,
  lab: { id: id(100), slug: 'city-lab', name: 'City Lab', city: 'Bareilly' },
  patientName: 'Asha Verma',
  items: [{ testId: id(1), name: 'CBC', pricePaise: 30000 }],
  totalPaise: 30000,
  collection: { mode: 'lab' as const, date: '2026-12-03', window: 'morning' as const, address: null },
  note: null,
  rejectReason: null,
  history: [],
  reportReady: false,
  createdAt: '2026-12-02T05:00:00.000Z',
};

const sent: unknown[] = [];
function serve(data = lab(), reply: () => Response = () => ok(LabBookingSchema, booking, 201)) {
  sent.length = 0;
  server.use(
    http.get(url(ENDPOINTS.labs.one('city-lab')), () => ok(LabProfileSchema, data)),
    http.post(url(ENDPOINTS.labs.book('city-lab')), async ({ request }) => {
      sent.push(await request.json());
      return reply();
    }),
  );
}
async function open() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
  renderWithProviders(<LabProfile slug="city-lab" />);
  await screen.findByLabelText('Patient name');
}
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
const pick = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));
const accept = () => pick(/I agree to this notice/);
const typeName = (value = 'Asha Verma') =>
  fireEvent.change(screen.getByLabelText('Patient name'), { target: { value } });
const chooseHome = () =>
  fireEvent.click(screen.getByRole('radio', { name: 'Collect from my home' }));
/** A form ready to send: one test, a name and the notice accepted. */
function fill() {
  pick(/CBC/);
  typeName();
  accept();
}

describe('lab booking form', () => {
  it('asks for a test, a name and the Records consent, and sends nothing without them', async () => {
    serve();
    await open();
    send();
    expect(screen.getByText('Choose at least one test.')).toBeTruthy();
    expect(screen.getByText('Enter the patient name.')).toBeTruthy();
    expect(screen.getByText('Accept the Records notice before sending the request.')).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('shows the Records notice unticked and requires it', async () => {
    serve();
    await open();
    expect(screen.getByText(/Doqto also keeps a copy in your Records/)).toBeTruthy();
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /I agree to this notice/ });
    expect(box.checked).toBe(false);
    pick(/CBC/);
    typeName();
    send();
    expect(screen.getByRole('alert').textContent).toBe(
      'Accept the Records notice before sending the request.',
    );
    expect(sent).toHaveLength(0);
  });

  it('requires an address for home collection', async () => {
    serve();
    await open();
    fill();
    chooseHome();
    send();
    expect(screen.getByText('Enter the address for home collection.')).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('sends a valid request and opens the new booking', async () => {
    serve();
    await open();
    fill();
    typeName('  Asha Verma ');
    send();
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/lab-bookings/${booking.id}`));
    expect(toast.success).toHaveBeenCalledWith('Request sent. The lab will confirm soon.');
    const body = CreateLabBookingRequestSchema.parse(sent[0]);
    expect(body).toMatchObject({
      testIds: [id(1)],
      patientName: 'Asha Verma',
      mode: 'lab',
      window: 'morning',
      recordsConsent: true,
    });
    expect(body.address).toBeUndefined();
  });

  it('preselects the test named in the link and sends the home address', async () => {
    search = new URLSearchParams({ tests: id(1) });
    serve();
    await open();
    await waitFor(() =>
      expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /CBC/ }).checked).toBe(true),
    );
    typeName();
    accept();
    chooseHome();
    fireEvent.change(screen.getByLabelText('Home address'), { target: { value: '12 MG Road' } });
    send();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ mode: 'home', address: '12 MG Road', testIds: [id(1)] });
  });

  it('falls back to a lab visit when a chosen test cannot be collected at home', async () => {
    serve();
    await open();
    fill();
    chooseHome();
    pick(/X-Ray/);
    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: 'I will visit the lab' }).checked,
    ).toBe(true);
    send();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ mode: 'lab' });
    expect(sent[0]).not.toHaveProperty('address');
  });

  it('sends the time of day shown when the lab is closed in the morning', async () => {
    const hours = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '12:00', end: '16:00' }));
    serve(lab({ hours }));
    await open();
    expect(screen.getByLabelText<HTMLSelectElement>('Time of day').value).toBe('afternoon');
    fill();
    send();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ window: 'afternoon' });
  });

  it.each([
    [500, 'INTERNAL', 'We could not send the request. Please try again.'],
    [409, 'CONFLICT', 'You have several requests waiting. Wait for an answer first.'],
  ] as const)('says why when the server answers %i', async (status, code, message) => {
    serve(lab(), () => apiError(status, code, 'no'));
    await open();
    fill();
    send();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('narrows a long test list by what is typed', async () => {
    const tests = ['CBC', 'Lipid', 'Thyroid', 'Sugar', 'Urine', 'Iron', 'Vitamin D'].map((n, i) =>
      labTest(i + 1, n),
    );
    serve(lab({ catalogue: { categories: [], tests } }));
    await open();
    const box = screen.getByLabelText('Search the tests in this lab');
    fireEvent.change(box, { target: { value: 'thy' } });
    expect(screen.getByRole('checkbox', { name: /Thyroid/ })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Lipid/ })).toBeNull();
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText('No tests match your search.')).toBeTruthy();
  });

  it('asks a signed-out person to sign in instead of showing the form', async () => {
    serve();
    renderWithProviders(<LabProfile slug="city-lab" />);
    const link = await screen.findByRole('link', { name: 'Sign in to send a request' });
    expect(link.getAttribute('href')).toBe('/login?next=%2Flabs%2Fcity-lab');
    expect(screen.queryByLabelText('Patient name')).toBeNull();
  });

  it('offers a retry when the lab cannot be loaded', async () => {
    server.use(http.get(url(ENDPOINTS.labs.one('city-lab')), () => HttpResponse.error()));
    renderWithProviders(<LabProfile slug="city-lab" />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
