import type { AdminBooking, AdminBookingPage } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookingsAdminClient } from '@/lib/api/admin-bookings';
import { BookingDetail, BookingList } from './bookings';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const ID = 'a'.repeat(24);
const DOCTOR = 'b'.repeat(24);
const PAYMENT = 'c'.repeat(24);
const row = {
  id: ID,
  status: 'confirmed' as const,
  date: '2026-12-12',
  slotStart: '2026-12-12T05:00:00.000Z',
  source: 'online' as const,
  doctorName: 'Dr Meera Shah',
  clinicName: 'Pune Clinic',
  patientName: '**',
  patientPhone: '******3210',
  bookingFeePaise: 1500,
  isDemo: true,
};
const page: AdminBookingPage = {
  items: [row],
  nextCursor: null,
  total: 1,
  doctors: [{ id: DOCTOR, name: 'Dr Meera Shah' }],
};
const detail: AdminBooking = {
  ...row,
  createdAt: '2026-12-01T05:00:00.000Z',
  history: [{ status: 'confirmed', at: '2026-12-01T05:00:00.000Z', actor: 'staff' }],
  payment: { id: PAYMENT, status: 'paid', owed: false, amountPaise: 1500, refund: null },
  revealable: ['phone', 'name'],
  cancellable: true,
};
const cancelled: AdminBooking = {
  ...detail,
  status: 'cancelled_by_clinic',
  cancellable: false,
};

const client = (over: Partial<BookingsAdminClient> = {}): BookingsAdminClient => ({
  list: async () => page,
  get: async () => detail,
  cancel: async () => ({
    outcome: 'cancelled',
    refund: 'refunded',
    patientTold: true,
    booking: cancelled,
  }),
  ...over,
});

afterEach(cleanup);

describe('admin bookings (AD-03)', () => {
  it('lists bookings and asks again with the chosen doctor, status and day', async () => {
    const list = vi.fn(async () => page);
    wrap(<BookingList client={client({ list })} />);
    const link = await screen.findByRole('link', { name: 'Dr Meera Shah' });
    expect(link.getAttribute('href')).toBe(`/admin/bookings/${ID}`);
    fireEvent.change(screen.getByLabelText('doctorBookings.doctor'), { target: { value: DOCTOR } });
    fireEvent.change(screen.getByLabelText('doctorBookings.statusLabel'), {
      target: { value: 'confirmed' },
    });
    fireEvent.change(screen.getByLabelText('doctorBookings.day'), {
      target: { value: '2026-12-12' },
    });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({
        doctorId: DOCTOR,
        status: 'confirmed',
        day: '2026-12-12',
        cursor: null,
      }),
    );
  });

  it('shows empty and error states', async () => {
    wrap(<BookingList client={client({ list: async () => ({ ...page, items: [] }) })} />);
    expect(await screen.findByText('doctorBookings.empty')).toBeTruthy();
    cleanup();
    wrap(<BookingList client={client({ list: () => Promise.reject(new Error('x')) })} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows history and payment, links to the payment, and reveals on request', async () => {
    const get = vi.fn(async () => detail);
    wrap(<BookingDetail id={ID} client={client({ get })} />);
    const link = await screen.findByRole('link', { name: 'doctorBookings.openPayment' });
    expect(link.getAttribute('href')).toBe(`/admin/payments/${PAYMENT}`);
    expect(screen.getByText('doctorBookings.actor.staff', { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'doctorBookings.showPhone' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith(ID, ['phone']));
  });

  it('cancels with a reason, once however often pressed, and says what happened', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const cancel = vi.fn(async () => {
      await gate;
      return {
        outcome: 'cancelled' as const,
        refund: 'owed' as const,
        patientTold: false,
        booking: cancelled,
      };
    });
    wrap(<BookingDetail id={ID} client={client({ cancel })} />);
    const button = await screen.findByRole('button', { name: 'doctorBookings.cancel' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('doctorBookings.reason'), {
      target: { value: ' clinic unreachable ' },
    });
    fireEvent.click(button);
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(button);
    release();
    expect(await screen.findByText('doctorBookings.refundResult.owed')).toBeTruthy();
    expect(screen.getByText('doctorBookings.callPatient')).toBeTruthy();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(ID, { reason: 'clinic unreachable' });
    expect(screen.queryByRole('button', { name: 'doctorBookings.cancel' })).toBeNull();
  });

  it('offers no cancel or payment link when the server says so', async () => {
    wrap(
      <BookingDetail
        id={ID}
        client={client({
          get: async () => ({ ...detail, cancellable: false, payment: null }),
        })}
      />,
    );
    expect(await screen.findByText('doctorBookings.noPayment')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'doctorBookings.cancel' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'doctorBookings.openPayment' })).toBeNull();
  });
});
