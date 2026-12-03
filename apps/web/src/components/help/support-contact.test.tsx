import { ENDPOINTS, SupportContactSchema, type SupportContact } from '@doqto/shared';
import { screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { handlers } from '@/mocks/handlers';
import { ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { SupportContactLinks } from './support-contact';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const serve = (data: SupportContact) => {
  let asked = 0;
  server.use(
    http.get(url(ENDPOINTS.supportContact), () => {
      asked += 1;
      return ok(SupportContactSchema, data);
    }),
  );
  return () => asked;
};

describe('patient support contact (AD-06)', () => {
  it('offers the saved phone and email as links', async () => {
    serve({ phone: '+91 98765 43210', email: 'help@doqto.in' });
    renderWithProviders(<SupportContactLinks />);
    const phone = await screen.findByRole('link', { name: /98765 43210/ });
    expect(phone.getAttribute('href')).toBe('tel:+919876543210');
    expect(screen.getByRole('link', { name: /help@doqto\.in/ }).getAttribute('href')).toBe(
      'mailto:help@doqto.in',
    );
  });

  it('adds nothing when the team has saved nothing', async () => {
    const asked = serve({ phone: null, email: null });
    renderWithProviders(<SupportContactLinks />);
    await waitFor(() => expect(asked()).toBe(1));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
