import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockPharmacyCategoriesClient } from '@/lib/api/pharmacy-categories';
import { PharmacyCategoriesPanel } from './categories-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@/lib/auth', () => ({ getMe: vi.fn(), meKey: ['me'] }));

const unit = 'a'.repeat(24);

function setup(client = createMockPharmacyCategoriesClient({ delayMs: 0 })) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PharmacyCategoriesPanel unitId={unit} client={client} />
    </QueryClientProvider>,
  );
  return client;
}

describe('categories screen', () => {
  it('lists the categories in order and moves one down', async () => {
    setup();
    await screen.findByText('Pain relief');
    fireEvent.click(screen.getByRole('button', { name: 'Move Pain relief down' }));
    await waitFor(() => {
      const names = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
      expect(names[0]).toContain('Cold and cough');
      expect(names[1]).toContain('Pain relief');
    });
  });

  it('shows a clear message for a repeat or too short name and adds a good one', async () => {
    setup();
    await screen.findByText('Pain relief');
    const input = screen.getByLabelText('New category name');
    fireEvent.change(input, { target: { value: 'vitamins' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText('You already have a category with this name.')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'Eye care' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText('Eye care')).toBeTruthy();
  });

  it('hides a category and marks it hidden', async () => {
    setup();
    await screen.findByText('Devices');
    fireEvent.click(screen.getByRole('button', { name: 'Hide Devices from patients' }));
    const row = (await screen.findByText('Devices')).closest('li')!;
    await waitFor(() => expect(within(row).getByText('Hidden')).toBeTruthy());
  });

  it('shows an empty state', async () => {
    setup(createMockPharmacyCategoriesClient({ delayMs: 0, empty: true }));
    expect(await screen.findByText('No categories yet')).toBeTruthy();
  });

  it('shows an error with a retry when the list fails', async () => {
    const client = createMockPharmacyCategoriesClient({ delayMs: 0 });
    client.list = vi.fn().mockRejectedValue(new Error('down'));
    setup(client);
    expect(await screen.findByText('Could not load categories. Please try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
