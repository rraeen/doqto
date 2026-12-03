import type { PlatformDoctor, PlatformDoctorList } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoctorDirectoryDetail, DoctorDirectoryList } from './doctor-directory';

const id = 'b'.repeat(24);
const doctor: PlatformDoctor = {
  id,
  name: 'Dr Asha Rao',
  city: 'lucknow',
  specialties: ['paediatrics'],
  ownerPhone: '+919876543210',
  verificationStatus: 'verified',
  listed: true,
  suspended: false,
  slug: 'dr-asha-rao-lucknow',
  ownerName: 'Asha Rao',
  gender: null,
  bio: null,
  languages: ['Hindi'],
  qualifications: ['MBBS'],
  experienceYears: 12,
  consultFeePaise: 50_000,
  bookingFeePaise: 1500,
  registration: { council: 'UP Medical Council', number: 'UP-1', year: 2011 },
  verifiedAt: '2026-11-01T00:00:00.000Z',
  verificationNotes: null,
  joinedAt: '2026-10-01T00:00:00.000Z',
  places: [
    {
      id: 'c'.repeat(24),
      name: 'Rao Clinic',
      addressLine: '12 Station Road',
      city: 'Lucknow',
      pincode: '226001',
      primary: true,
    },
  ],
  bookings: { total: 3, upcoming: 1, byStatus: [{ status: 'completed', count: 2 }] },
  suspension: null,
};
const page: PlatformDoctorList = { items: [doctor], nextCursor: 'next', total: 2 };

const api = vi.hoisted(() => ({
  listDoctors: vi.fn(),
  getDoctor: vi.fn(),
  moderateDoctor: vi.fn(),
  adminDoctorsKey: ['admin', 'doctors'],
}));
vi.mock('@/lib/api/admin-doctors', () => api);
const me = vi.hoisted(() => ({ getMe: vi.fn(), meKey: ['me'] }));
vi.mock('@/lib/auth', () => me);
const echo = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;
vi.mock('@/i18n/admin', () => ({ useT: () => echo, useI18n: () => ({ t: echo, locale: 'en' }) }));

const wrap = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );

describe('doctors list and detail (AD-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    me.getMe.mockResolvedValue({ platformRoles: ['verifier'] });
    api.listDoctors.mockResolvedValue(page);
    api.getDoctor.mockResolvedValue(doctor);
    api.moderateDoctor.mockResolvedValue(doctor);
  });
  afterEach(cleanup);

  it('searches, filters by status and loads the next page', async () => {
    wrap(<DoctorDirectoryList />);
    const link = await screen.findByRole('link', { name: 'Dr Asha Rao' });
    expect(link.getAttribute('href')).toBe(`/admin/doctors/${id}`);
    fireEvent.change(screen.getByLabelText('directory.search'), { target: { value: ' 98765 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'directory.searchGo' }));
    await waitFor(() =>
      expect(api.listDoctors).toHaveBeenLastCalledWith({
        q: '98765',
        status: undefined,
        cursor: undefined,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'directory.status.suspended' }));
    await waitFor(() =>
      expect(api.listDoctors).toHaveBeenLastCalledWith({
        q: '98765',
        status: 'suspended',
        cursor: undefined,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'directory.more' }).hasAttribute('disabled'),
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: 'directory.more' }));
    await waitFor(() =>
      expect(api.listDoctors).toHaveBeenLastCalledWith({
        q: '98765',
        status: 'suspended',
        cursor: 'next',
      }),
    );
  });

  it('says when nothing matches, and when the list cannot load', async () => {
    api.listDoctors.mockResolvedValue({ items: [], nextCursor: null, total: 0 });
    wrap(<DoctorDirectoryList />);
    expect(await screen.findByText('directory.empty')).toBeTruthy();
    cleanup();
    api.listDoctors.mockRejectedValue(new Error('down'));
    wrap(<DoctorDirectoryList />);
    expect((await screen.findByRole('alert')).textContent).toBe('common.somethingWrong');
  });

  it('shows the profile, places and booking counts, and suspends only with a reason', async () => {
    wrap(<DoctorDirectoryDetail id={id} />);
    expect(await screen.findByText('Rao Clinic')).toBeTruthy();
    expect(screen.getByText('doctorDirectory.upcoming {"count":1}')).toBeTruthy();
    const suspend = 'directory.suspend {"name":"Dr Asha Rao"}';
    fireEvent.click(await screen.findByRole('button', { name: suspend }));
    fireEvent.click(screen.getByRole('button', { name: suspend }));
    expect(await screen.findByText('directory.reasonShort')).toBeTruthy();
    expect(api.moderateDoctor).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('directory.reason'), {
      target: { value: ' Complaint ' },
    });
    fireEvent.click(screen.getByRole('button', { name: suspend }));
    await waitFor(() =>
      expect(api.moderateDoctor).toHaveBeenCalledWith({ id, suspend: true, reason: 'Complaint' }),
    );
  });

  it('shows why a doctor is suspended and restores with a reason', async () => {
    api.getDoctor.mockResolvedValue({
      ...doctor,
      listed: false,
      suspended: true,
      suspension: { reason: 'Complaint', at: '2026-12-01T00:00:00.000Z', byName: 'Sam' },
    });
    wrap(<DoctorDirectoryDetail id={id} />);
    expect(await screen.findByText('directory.reasonLine {"reason":"Complaint"}')).toBeTruthy();
    const restore = 'directory.restore {"name":"Dr Asha Rao"}';
    fireEvent.click(await screen.findByRole('button', { name: restore }));
    fireEvent.change(screen.getByLabelText('directory.reason'), { target: { value: 'Cleared' } });
    fireEvent.click(screen.getByRole('button', { name: restore }));
    await waitFor(() =>
      expect(api.moderateDoctor).toHaveBeenCalledWith({ id, suspend: false, reason: 'Cleared' }),
    );
  });

  it('offers no suspend button to a role that cannot suspend', async () => {
    me.getMe.mockResolvedValue({ platformRoles: ['support'] });
    wrap(<DoctorDirectoryDetail id={id} />);
    expect(await screen.findByText('Rao Clinic')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
