import { ENDPOINTS, LabCompareListSchema, LabListSchema } from '@doqto/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { ok, url } from '@/mocks/respond';
import { renderWithProviders } from '@/test/render';
import { LabsPage } from './labs-page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => resetMockDb());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const id = (n: number) => String(n).padStart(24, '0');
const lab = (n: number, name: string, matchedTests: string[] = []) => ({
  id: id(n),
  slug: `lab-${n}`,
  name,
  city: 'Bareilly',
  nablAccredited: n === 1,
  homeCollection: n === 1,
  turnaroundHours: n === 1 ? 24 : null,
  testCount: 5,
  matchedTests,
});
const row = (n: number, labName: string, pricePaise: number, homeCollection: boolean) => ({
  labId: id(n),
  slug: `lab-${n}`,
  labName,
  city: 'Bareilly',
  testId: id(n + 10),
  testName: 'CBC',
  pricePaise,
  homeCollection,
  distanceKm: null,
});

const asked: string[] = [];
function serve() {
  asked.length = 0;
  server.use(
    // Before the list: `/labs/compare` is its own route.
    http.get(url(ENDPOINTS.labs.compare), ({ request }) => {
      const p = new URL(request.url).searchParams;
      asked.push(`compare:${p.get('q')}:${p.get('sort')}:${p.get('city') ?? ''}`);
      if (p.get('q') !== 'cbc') return ok(LabCompareListSchema, { items: [] });
      const cheap = row(2, 'Budget Lab', 20000, false);
      const near = row(1, 'City Lab', 35000, true);
      return ok(LabCompareListSchema, {
        items:
          p.get('sort') === 'nearest' && p.get('city') === 'Bareilly'
            ? [near, cheap]
            : [cheap, near],
      });
    }),
    http.get(url(ENDPOINTS.labs.list), ({ request }) => {
      const q = new URL(request.url).searchParams.get('q');
      asked.push(`list:${q}`);
      const items = !q
        ? [lab(1, 'City Lab'), lab(2, 'Budget Lab')]
        : q === 'cbc'
          ? [lab(1, 'City Lab', ['CBC'])]
          : [];
      return ok(LabListSchema, { items });
    }),
  );
}
const type = (value: string) =>
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
const priceLinks = () => screen.queryAllByRole('link', { name: /₹/ });
const compareRows = () =>
  priceLinks().map((a) => [a.closest('li')!.textContent, a.getAttribute('href')]);

describe('lab search', () => {
  it('lists the labs with a link to each, and no comparison before a search', async () => {
    serve();
    renderWithProviders(<LabsPage />);
    expect(await screen.findByRole('heading', { name: 'City Lab' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Budget Lab' })).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'View tests' }).map((a) => a.getAttribute('href')),
    ).toEqual(['/labs/lab-1', '/labs/lab-2']);
    expect(screen.queryByText('Prices for this search')).toBeNull();
  });

  it('filters the labs by the search and compares the test prices', async () => {
    serve();
    renderWithProviders(<LabsPage />);
    await screen.findByRole('heading', { name: 'Budget Lab' });
    type('  cbc ');
    expect(await screen.findByText('Offers: CBC')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Budget Lab' })).toBeNull();
    await waitFor(() => expect(priceLinks()).toHaveLength(2));
    expect(compareRows()).toEqual([
      [expect.stringContaining('Budget Lab · Bareilly · At the lab'), `/labs/lab-2?tests=${id(12)}`],
      [
        expect.stringContaining('City Lab · Bareilly · Home collection'),
        `/labs/lab-1?tests=${id(11)}`,
      ],
    ]);
    expect(asked).toContain('list:cbc');
    expect(asked).toContain('compare:cbc:price:');
    expect(screen.queryByRole('combobox', { name: 'Your city' })).toBeNull();
  });

  it('asks for the city when "This city first" is chosen, and puts that city first', async () => {
    serve();
    renderWithProviders(<LabsPage />);
    type('cbc');
    await waitFor(() => expect(priceLinks()).toHaveLength(2));
    const near = screen.getByRole('button', { name: 'This city first' });
    expect(near.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(near);
    expect(near.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Enter your city to see its labs first.')).toBeTruthy();
    const city = screen.getByRole('combobox', { name: 'Your city' });
    // The same city suggestions as the doctor search.
    expect(document.getElementById(city.getAttribute('list')!)!.innerHTML).toContain('Bareilly');
    fireEvent.change(city, { target: { value: ' Bareilly ' } });
    await waitFor(() => expect(compareRows()[0]?.[1]).toBe(`/labs/lab-1?tests=${id(11)}`));
    expect(asked).toContain('compare:cbc:nearest:Bareilly');
    expect(screen.queryByText('Enter your city to see its labs first.')).toBeNull();
    // Price order ignores the city.
    fireEvent.click(screen.getByRole('button', { name: 'Lowest price' }));
    await waitFor(() => expect(compareRows()[0]?.[1]).toBe(`/labs/lab-2?tests=${id(12)}`));
    expect(asked.some((a) => a.startsWith('compare:cbc:price:B'))).toBe(false);
  });

  it('says when nothing matches, in both the comparison and the list', async () => {
    serve();
    renderWithProviders(<LabsPage />);
    type('zzz');
    expect(await screen.findByText('No lab lists a test with that name.')).toBeTruthy();
    expect(await screen.findByText('No labs found yet.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View tests' })).toBeNull();
  });

  it('does not compare on a single letter', async () => {
    serve();
    renderWithProviders(<LabsPage />);
    type('c');
    await waitFor(() => expect(asked).toContain('list:c'));
    expect(screen.queryByText('Prices for this search')).toBeNull();
    expect(asked.some((a) => a.startsWith('compare:'))).toBe(false);
  });

  it('shows an error, not an empty list, when the labs cannot be loaded', async () => {
    server.use(http.get(url(ENDPOINTS.labs.list), () => HttpResponse.error()));
    renderWithProviders(<LabsPage />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('No labs found yet.')).toBeNull();
  });
});
