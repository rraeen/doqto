import { ENDPOINTS } from '@doqto/shared';
import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabBookingsPage } from './lab-bookings-page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => resetMockDb());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('lab bookings when the server cannot be reached', () => {
  it('says so and offers a retry, instead of telling a signed-in person to sign in', async () => {
    server.use(http.get(url(ENDPOINTS.me), () => HttpResponse.error()));
    renderWithProviders(<LabBookingsPage />);
    // The session check tries once more after a failure, so allow for that second try.
    const alert = await screen.findByRole('alert', {}, { timeout: 4000 });
    expect(alert.textContent).toContain('You seem to be offline');
    expect(screen.queryByText(/Sign in to see/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('shows the sign-in step when the server really says the person is signed out', async () => {
    renderWithProviders(<LabBookingsPage />);
    expect(await screen.findByText(/Sign in to see/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tries again when asked', async () => {
    let calls = 0;
    server.use(
      http.get(url(ENDPOINTS.me), () => {
        calls += 1;
        return HttpResponse.error();
      }),
    );
    renderWithProviders(<LabBookingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }, { timeout: 4000 }));
    const before = calls;
    await vi.waitFor(() => expect(calls).toBeGreaterThan(before), { timeout: 4000 });
  });
});
