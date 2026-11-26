import type { DoctorStatus } from '@doqto/shared';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { todayIst } from '@/lib/booking';
import { renderWithProviders } from '@/test/render';
import { LiveStatus } from './live-status';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const getDoctorStatus = vi.fn();
// What the API call answers. A plain function, not vi.fn(): vi.fn() records a settled copy of a
// rejected promise that nobody handles, which the runner reports as a failure.
let answer: () => Promise<unknown> = () => Promise.resolve(null);
vi.mock('@/lib/api/lazy', () => ({
  searchApi: {
    getDoctorStatus: (...a: unknown[]) => {
      getDoctorStatus(...a);
      return answer();
    },
  },
  appointmentsApi: {},
}));

const ID = '665f1c2b9d3e4a0012ab34cd';
const status = (over: Partial<DoctorStatus> = {}): DoctorStatus => ({
  doctorId: ID,
  clinicId: null,
  date: todayIst(),
  state: 'in_clinic',
  delayMinutes: 0,
  etaAt: null,
  message: null,
  currentToken: 3,
  queueLength: 4,
  updatedAt: new Date().toISOString(),
  ...over,
});

describe('LiveStatus', () => {
  beforeEach(() => getDoctorStatus.mockReset());

  it('paints the server status first, then follows the poll', async () => {
    answer = () => Promise.resolve(status({ currentToken: 5, queueLength: 2 }));
    renderWithProviders(<LiveStatus doctorId={ID} initial={status()} />);
    expect(screen.getByText('In clinic')).toBeTruthy();
    expect(screen.getByText('Now serving token 3')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Now serving token 5')).toBeTruthy());
    expect(screen.getByText('Waiting: 2')).toBeTruthy();
  });

  it('says not updated, and not "in clinic", when nothing was set today', async () => {
    answer = () => Promise.resolve(status({ state: 'not_started', updatedAt: null }));
    renderWithProviders(
      <LiveStatus doctorId={ID} initial={status({ state: 'not_started', updatedAt: null })} />,
    );
    expect(screen.getByText('Not updated today')).toBeTruthy();
    expect(screen.queryByText('In clinic')).toBeNull();
  });

  it('keeps the last data when the poll fails', async () => {
    answer = () => new Promise((_, reject) => setTimeout(() => reject(new Error('offline')), 10));
    renderWithProviders(<LiveStatus doctorId={ID} initial={status()} />);
    await waitFor(() => expect(getDoctorStatus).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Couldn't refresh/)).toBeTruthy(), {
      timeout: 5000,
    });
    expect(screen.getByText('In clinic')).toBeTruthy();
  });

  it.each([
    ['running_late', 'Running late'],
    ['on_break', 'On a break'],
    ['done_for_day', 'Done for the day'],
    ['on_leave', 'On leave today'],
  ] as const)('shows a text label for %s', (state, label) => {
    answer = () => Promise.resolve(status({ state }));
    renderWithProviders(<LiveStatus doctorId={ID} initial={status({ state, delayMinutes: 20 })} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('points to another day when the doctor is on leave', () => {
    answer = () => Promise.resolve(status({ state: 'on_leave' }));
    renderWithProviders(
      <LiveStatus doctorId={ID} initial={status({ state: 'on_leave' })} bookHref="/book" />,
    );
    expect(screen.getByRole('link', { name: 'Book another day' }).getAttribute('href')).toBe(
      '/book',
    );
  });
});
