import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api/pharmacy';
import { useDebounced } from '@/lib/records';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { mockPharmacyProduct, resetPharmacyMock } from '@/mocks/handlers-pharmacy';
import { renderWithProviders } from '@/test/render';
import { PharmacyHome } from './pharmacy-home';
import { ProductGallery, ProductThumb } from './product-image';
import { ProductPage } from './product-page';
import { ShopPage } from './shop-page';

vi.setConfig({ testTimeout: 20_000 });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  resetPharmacyMock();
});
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
  server.events.removeAllListeners();
});
afterAll(() => server.close());

describe('search debounce', () => {
  it('useDebounced settles once, 300 ms after the last keystroke', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 300), {
      initialProps: { v: '' },
    });
    for (const v of ['p', 'pa', 'par']) {
      rerender({ v });
      act(() => void vi.advanceTimersByTime(100));
    }
    expect(result.current).toBe('');
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current).toBe('par');
  });

  it('a burst of keystrokes in a shop makes one search request', async () => {
    const queries: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.has('q')) queries.push(u.searchParams.get('q')!);
    });
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    const box = await screen.findByLabelText('Search in this shop');
    await screen.findByText('Paracetamol 500 mg');
    for (const value of ['pa', 'par', 'para']) fireEvent.change(box, { target: { value } });
    await waitFor(() => expect(queries).toEqual(['para']));
    await new Promise((r) => setTimeout(r, 500));
    expect(queries).toEqual(['para']);
  });

  it('a burst of keystrokes on the pharmacy home makes one search request', async () => {
    const queries: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.has('q')) queries.push(u.searchParams.get('q')!);
    });
    renderWithProviders(<PharmacyHome />);
    await screen.findByText('Sharma Medical Store');
    const box = screen.getByLabelText('Search medicines, brands or pharmacies');
    for (const value of ['gu', 'gup', 'gupta']) fireEvent.change(box, { target: { value } });
    await waitFor(() => expect(queries).toEqual(['gupta']));
    await new Promise((r) => setTimeout(r, 500));
    expect(queries).toEqual(['gupta']);
  });
});

describe('product images', () => {
  it('shows a placeholder, no broken image, when there is none', () => {
    const { container } = renderWithProviders(<ProductThumb src={null} name="Crocin" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.aspect-square')).not.toBeNull();
  });

  it('shows the picture with the product name as alt text', () => {
    renderWithProviders(<ProductThumb src="https://cdn.test/a.jpg" name="Crocin" />);
    expect(screen.getByAltText('Crocin').getAttribute('src')).toBe('https://cdn.test/a.jpg');
  });

  it('switches the main picture from the thumbnails', () => {
    renderWithProviders(
      <ProductGallery
        images={['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg']}
        name="Crocin"
        label={(n, total) => `Picture ${n} of ${total}`}
      />,
    );
    expect(screen.getAllByAltText('Crocin')[0]!.getAttribute('src')).toBe('https://cdn.test/a.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Picture 2 of 2' }));
    expect(screen.getAllByAltText('Crocin')[0]!.getAttribute('src')).toBe('https://cdn.test/b.jpg');
  });

  it('has no thumbnail row for a single picture', () => {
    renderWithProviders(
      <ProductGallery images={['https://cdn.test/a.jpg']} name="X" label={() => 'p'} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('product page price and availability', () => {
  it('shows price, struck-through MRP, discount and the most you can add, as text', async () => {
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Paracetamol' });
    const card = page.items[0]!;
    renderWithProviders(<ProductPage id={card.id} />);
    expect(await screen.findByText('In stock')).toBeTruthy();
    expect(screen.getByText(/^MRP /).className).toContain('line-through');
    if (card.discountPercent > 0) expect(screen.getByText(`${card.discountPercent}% off`)).toBeTruthy();
    expect(screen.getByText(`You can add up to ${card.maxQuantity}.`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy();
  });

  it('says out of stock in words, with a disabled button, and no max line', async () => {
    const page = await api.listPharmacyProducts('sharma-medical-store', { q: 'Paracetamol' });
    mockPharmacyProduct(page.items[0]!.id)!.stockNow = 0;
    renderWithProviders(<ProductPage id={page.items[0]!.id} />);
    const out = await screen.findByText('Out of stock');
    expect(out).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByText(/You can add up to/)).toBeNull();
  });
});

describe('shop filters', () => {
  it('the in-stock filter hides out-of-stock items; Rx cards have no add button', async () => {
    renderWithProviders(<ShopPage slug="sharma-medical-store" />);
    await screen.findByText('Vitamin C 500 mg');
    fireEvent.click(screen.getByLabelText('In stock only'));
    await waitFor(() => expect(screen.queryByText('Vitamin C 500 mg')).toBeNull());
    const rx = screen.queryByText('Amoxicillin 500 mg')?.closest('li');
    if (rx) expect(within(rx).queryByRole('button')).toBeNull();
  });
});
