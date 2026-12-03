import type { PlatformClinic } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClinicDirectoryDetail, ClinicDirectoryList } from './clinic-directory';

const id = 'b'.repeat(24);
const clinic: PlatformClinic = {
  id,
  name: 'Zenith Care',
  city: 'Hubballi',
  type: 'hospital',
  ownerPhone: '+919876543210',
  verificationStatus: 'verified',
  listed: true,
  suspended: false,
  slug: 'zenith-care-hubballi',
  ownerName: 'Meera',
  about: null,
  phone: null,
  addressLine: '12 Main Road',
  state: 'Karnataka',
  pincode: '580021',
  registration: { authority: 'Health Department', number: 'CEA-1' },
  verifiedAt: '2026-11-01T00:00:00.000Z',
  verificationNotes: null,
  joinedAt: '2026-10-01T00:00:00.000Z',
  places: [
    {
      id: 'c'.repeat(24),
      name: 'Zenith Main',
      addressLine: '12 Main Road',
      city: 'Hubballi',
      pincode: '580021',
    },
  ],
  doctors: [{ id: 'd'.repeat(24), name: 'Dr Asha Rao', title: 'Consultant', listed: true }],
  bookings: { total: 3, upcoming: 1, byStatus: [{ status: 'completed', count: 2 }] },
  suspension: null,
};

const api = vi.hoisted(() => ({
  listClinics: vi.fn(),
  getClinic: vi.fn(),
  moderateClinic: vi.fn(),
  adminClinicsKey: ['admin', 'clinics'],
}));
vi.mock('@/lib/api/admin-clinics', () => api);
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

describe('hospitals and clinics list and detail (AD-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    me.getMe.mockResolvedValue({ platformRoles: ['verifier'] });
    api.listClinics.mockResolvedValue({ items: [clinic], nextCursor: null, total: 1 });
    api.getClinic.mockResolvedValue(clinic);
    api.moderateClinic.mockResolvedValue(clinic);
  });
  afterEach(cleanup);

  it('lists them with a link to each', async () => {
    wrap(<ClinicDirectoryList />);
    const link = await screen.findByRole('link', { name: 'Zenith Care' });
    expect(link.getAttribute('href')).toBe(`/admin/clinics/${id}`);
    expect(screen.getByText(/clinicDirectory\.type\.hospital/)).toBeTruthy();
  });

  it('shows places, linked doctors and bookings, and suspends with a reason', async () => {
    wrap(<ClinicDirectoryDetail id={id} />);
    expect(await screen.findByText('Zenith Main')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dr Asha Rao' }).getAttribute('href')).toBe(
      `/admin/doctors/${'d'.repeat(24)}`,
    );
    expect(screen.getByText('doctorDirectory.upcoming {"count":1}')).toBeTruthy();
    const suspend = 'directory.suspend {"name":"Zenith Care"}';
    fireEvent.click(await screen.findByRole('button', { name: suspend }));
    fireEvent.change(screen.getByLabelText('directory.reason'), {
      target: { value: 'Complaint' },
    });
    fireEvent.click(screen.getByRole('button', { name: suspend }));
    await waitFor(() =>
      expect(api.moderateClinic).toHaveBeenCalledWith({ id, suspend: true, reason: 'Complaint' }),
    );
  });

  it('offers nothing to suspend before there is a public listing', async () => {
    api.getClinic.mockResolvedValue({
      ...clinic,
      slug: null,
      listed: false,
      verificationStatus: 'pending',
      places: [],
      doctors: [],
    });
    wrap(<ClinicDirectoryDetail id={id} />);
    expect(await screen.findByText('clinicDirectory.notPublished')).toBeTruthy();
    expect(screen.getByText('clinicDirectory.noDoctors')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says when one cannot be loaded', async () => {
    api.getClinic.mockRejectedValue(new Error('down'));
    wrap(<ClinicDirectoryDetail id={id} />);
    expect((await screen.findByRole('alert')).textContent).toBe('common.somethingWrong');
  });
});
