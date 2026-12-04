import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { HomeDashboard } from './home-dashboard';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/appointments/use-appointments', () => ({
  useAppointments: () => ({ me: { data: { name: 'Riya' }, isPending: false }, all: [] }),
}));
vi.mock('@/lib/bookable-doctors', () => ({
  BOOKING_CITY: 'Bareilly',
  useBookableDoctors: () => ({ doctors: [], isPending: false }),
}));

describe('home quick actions', () => {
  it('offers Appointments once, with no separate Book visit tile', () => {
    renderWithProviders(<HomeDashboard />);
    const quick = screen.getByRole('region', { name: 'Quick actions' });
    const links = within(quick).getAllByRole('link');
    const hrefs = links.map((a) => a.getAttribute('href'));
    expect(hrefs[0]).toBe('/appointments');
    expect(hrefs).not.toContain('/appointments/new');
    expect(within(quick).queryByRole('link', { name: 'Book visit' })).toBeNull();
    expect(links[0]!.className).toContain('neu-glow');
  });
});
