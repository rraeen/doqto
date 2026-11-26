import type { AppointmentPosition } from '@doqto/shared';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentCardData } from '@/lib/appointments-view';
import { renderWithProviders } from '@/test/render';
import { QueueBadge, QueuePanel } from './queue-position';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const getAppointmentPosition = vi.fn();
vi.mock('@/lib/api/lazy', () => ({
  searchApi: {},
  appointmentsApi: { getAppointmentPosition: (...a: unknown[]) => getAppointmentPosition(...a) },
}));

const ID = '665f1c2b9d3e4a0012ab34cd';
const visit = (over: Partial<AppointmentCardData> = {}): AppointmentCardData => ({
  id: ID,
  doctor: { id: 'd1', name: 'Dr A', slug: 'dr-a', specialty: 'GP' },
  clinic: { name: 'C', area: null },
  start: new Date().toISOString(),
  status: 'checked_in',
  api: { doctorId: 'd1', clinicId: 'c1' },
  ...over,
});
const position = (over: Partial<AppointmentPosition> = {}): AppointmentPosition => ({
  appointmentId: ID,
  status: 'checked_in',
  queueToken: 7,
  currentToken: 3,
  tokensAhead: 4,
  estimatedWaitMinutes: { min: 26, max: 38 },
  doctorState: 'in_clinic',
  delayMinutes: 0,
  updatedAt: new Date().toISOString(),
  ...over,
});

describe('queue position', () => {
  beforeEach(() => getAppointmentPosition.mockReset());

  it('shows the real token, people ahead and a wait range', async () => {
    getAppointmentPosition.mockResolvedValue(position());
    renderWithProviders(<QueuePanel visit={visit()} />);
    await waitFor(() => expect(screen.getByText('About 26 to 38 min')).toBeTruthy());
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('shows a badge with the token and people ahead', async () => {
    getAppointmentPosition.mockResolvedValue(position());
    renderWithProviders(<QueueBadge visit={visit()} />);
    await waitFor(() => expect(screen.getByText(/Token 7/)).toBeTruthy());
    expect(screen.getByText(/4 ahead/)).toBeTruthy();
  });

  it('tells a confirmed patient to show the visit code', async () => {
    getAppointmentPosition.mockResolvedValue(
      position({
        status: 'confirmed',
        queueToken: null,
        tokensAhead: null,
        estimatedWaitMinutes: null,
      }),
    );
    renderWithProviders(<QueuePanel visit={visit({ status: 'confirmed' })} />);
    await waitFor(() => expect(screen.getByText(/visit code at the front desk/)).toBeTruthy());
  });

  it('asks nothing for sample visits, closed visits and other days', () => {
    renderWithProviders(<QueueBadge visit={visit({ api: undefined })} />);
    renderWithProviders(<QueueBadge visit={visit({ status: 'completed' })} />);
    renderWithProviders(<QueueBadge visit={visit({ start: '2020-01-01T05:00:00Z' })} />);
    expect(getAppointmentPosition).not.toHaveBeenCalled();
  });
});
