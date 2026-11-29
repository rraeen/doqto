import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockPharmacyProductsClient } from '@/lib/api/pharmacy-products';
import { PharmacyProductsPanel } from './products-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@/lib/auth', () => ({ getMe: vi.fn(), meKey: ['me'] }));

const unit = 'a'.repeat(24);

function setup(client = createMockPharmacyProductsClient({ delayMs: 0 })) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PharmacyProductsPanel unitId={unit} client={client} />
    </QueryClientProvider>,
  );
  return client;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('products screen', () => {
  it('lists products with low and out-of-stock badges and the Rx tag', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    expect(screen.getAllByText('Low stock').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0);
    expect(screen.getByText('Prescription')).toBeTruthy();
  });

  it('filters by stock and shows a no-match state with a way back', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 'out' } });
    await screen.findByText('Vitamin C 500 mg');
    expect(screen.queryByText('Paracetamol 500 mg')).toBeNull();
    type('Search by name, brand or generic', 'zzzz');
    expect(await screen.findByText('No product matches', {}, { timeout: 2000 })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Paracetamol 500 mg')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    setup(createMockPharmacyProductsClient({ delayMs: 0, empty: true }));
    expect(await screen.findByText('No products yet')).toBeTruthy();
  });

  it('shows an error with retry when the list fails', async () => {
    const client = createMockPharmacyProductsClient({ delayMs: 0 });
    client.list = vi.fn().mockRejectedValue(new Error('down'));
    setup(client);
    expect(await screen.findByText('Could not load products. Please try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('tells the shop a prescription product cannot be sold online', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByLabelText('Prescription needed'));
    expect(screen.getByRole('note').textContent).toMatch(/cannot buy them online/);
  });

  it('blocks a price above the MRP and shows the field message', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));
    type('Name', 'Cetirizine 10 mg');
    type('MRP (₹)', '30');
    type('Selling price (₹)', '35');
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByText('The selling price cannot be more than the MRP.')).toBeTruthy();
  });

  it('shows the API message on the name field for a blocked drug', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));
    type('Name', 'Tramadol 50 mg');
    type('MRP (₹)', '100');
    type('Selling price (₹)', '90');
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByText(/prescription-only drug that cannot be listed/)).toBeTruthy();
  });

  it('saves a new product and shows it in the list', async () => {
    setup();
    await screen.findByText('Paracetamol 500 mg');
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));
    type('Name', 'Cetirizine 10 mg');
    type('MRP (₹)', '40');
    type('Selling price (₹)', '36');
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy());
    expect(await screen.findByText('Cetirizine 10 mg')).toBeTruthy();
  });
});
