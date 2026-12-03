import type { LabAdminBooking, LabAdminBookingPage } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LabBookingsAdminClient } from '@/lib/api/admin-lab-bookings';
import { LabBookingDetail, LabBookingList } from './lab-bookings';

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
const UNIT = 'b'.repeat(24);
const row = {
  id: ID,
  code: 'K7Q2MX',
  status: 'requested' as const,
  unitId: UNIT,
  labName: 'North Lab',
  patientName: '**',
  patientPhone: '+91******3210',
  mode: 'lab' as const,
  date: '2026-12-03',
  window: 'morning' as const,
  testCount: 2,
  totalPaise: 50000,
  createdAt: '2026-12-01T05:00:00.000Z',
};
const page: LabAdminBookingPage = {
  items: [row],
  nextCursor: null,
  total: 1,
  labs: [{ unitId: UNIT, name: 'North Lab' }],
};
const detail: LabAdminBooking = {
  ...row,
  labPhone: '+912212345678',
  rejectReason: null,
  reportUploadedAt: null,
  history: [
    { status: 'requested', at: '2026-12-01T05:00:00.000Z' },
    { status: 'accepted', at: '2026-12-01T06:00:00.000Z' },
  ],
  revealable: ['phone', 'name'],
};

afterEach(cleanup);

describe('lab bookings for support (LB-21)', () => {
  it('lists bookings and asks again with the chosen lab, status and day', async () => {
    const list = vi.fn(async () => page);
    const client: LabBookingsAdminClient = { list, get: async () => detail };
    wrap(<LabBookingList client={client} />);
    const link = await screen.findByRole('link', { name: 'K7Q2MX' });
    expect(link.getAttribute('href')).toBe(`/admin/lab-bookings/${ID}`);
    fireEvent.change(screen.getByLabelText('labBookings.lab'), { target: { value: UNIT } });
    fireEvent.change(screen.getByLabelText('labBookings.statusLabel'), {
      target: { value: 'accepted' },
    });
    fireEvent.change(screen.getByLabelText('labBookings.day'), { target: { value: '2026-12-03' } });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({
        unitId: UNIT,
        status: 'accepted',
        day: '2026-12-03',
        cursor: null,
      }),
    );
  });

  it('shows the timeline and reveals the phone only when asked', async () => {
    const get = vi.fn(async (_id: string, reveal: readonly string[]) =>
      reveal.includes('phone')
        ? { ...detail, patientPhone: '+919876543210', revealable: ['name' as const] }
        : detail,
    );
    const client: LabBookingsAdminClient = { list: async () => page, get };
    wrap(<LabBookingDetail id={ID} client={client} />);
    expect(await screen.findByText('+91******3210')).toBeTruthy();
    expect(screen.getByText('labBookings.status.accepted')).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith(ID, []);
    fireEvent.click(screen.getByRole('button', { name: 'labBookings.showPhone' }));
    expect(await screen.findByText('+919876543210')).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith(ID, ['phone']);
    expect(screen.queryByRole('button', { name: 'labBookings.showPhone' })).toBeNull();
  });

  it('offers no reveal to a role that may not see the fields', async () => {
    const client: LabBookingsAdminClient = {
      list: async () => page,
      get: async () => ({ ...detail, revealable: [] }),
    };
    wrap(<LabBookingDetail id={ID} client={client} />);
    await screen.findByText('+91******3210');
    expect(screen.queryByRole('button', { name: 'labBookings.showPhone' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'labBookings.showName' })).toBeNull();
  });
});
