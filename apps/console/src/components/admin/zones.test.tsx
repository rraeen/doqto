import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@doqto/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZonesManager } from './zones';

const zone = {
  id: 'a'.repeat(24),
  name: 'Central Lucknow',
  city: 'Lucknow',
  pincodes: ['226001', '226002'],
  active: true,
  shopCount: 7,
  peopleCount: 2,
  openOrderCount: 3,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

const listZones = vi.fn();
const createZone = vi.fn();
const updateZone = vi.fn();
const deleteZone = vi.fn();

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/lib/admin-api', () => ({
  zonesKey: ['admin', 'zones'],
  listZones: (...a: unknown[]) => listZones(...a),
  listUnassignedShops: () => Promise.resolve({ items: [] }),
  unassignedShopsKey: ['admin', 'zones', 'unassigned'],
  createZone: (...a: unknown[]) => createZone(...a),
  updateZone: (...a: unknown[]) => updateZone(...a),
  deleteZone: (...a: unknown[]) => deleteZone(...a),
  authErrorKey: () => 'authError.generic',
}));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ZonesManager />
    </QueryClientProvider>,
  );
}

function fillForm(pincodes: string) {
  fireEvent.click(screen.getByRole('button', { name: 'zones.add' }));
  fireEvent.change(screen.getByLabelText('zones.name'), { target: { value: 'North' } });
  fireEvent.change(screen.getByLabelText('zones.city'), { target: { value: 'Kanpur' } });
  fireEvent.change(screen.getByLabelText(/zones\.pincodes/), { target: { value: pincodes } });
}

describe('admin zones', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listZones.mockResolvedValue({ items: [zone] });
    createZone.mockResolvedValue(zone);
    deleteZone.mockResolvedValue({ deleted: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists name, city, pincodes and shop count', async () => {
    renderIt();
    expect(await screen.findByText('Central Lucknow')).toBeTruthy();
    expect(screen.getByText('Lucknow')).toBeTruthy();
    expect(screen.getByText('226001, 226002')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
  });

  it('creates a zone from comma and space separated pincodes', async () => {
    renderIt();
    await screen.findByText('Central Lucknow');
    fillForm('226010, 226011  226012');
    fireEvent.click(screen.getByRole('button', { name: 'zones.save' }));
    await waitFor(() =>
      expect(createZone).toHaveBeenCalledWith({
        name: 'North',
        city: 'Kanpur',
        pincodes: ['226010', '226011', '226012'],
        active: true,
      }),
    );
  });

  it('blocks invalid pincodes before calling the API', async () => {
    renderIt();
    await screen.findByText('Central Lucknow');
    fillForm('12345');
    fireEvent.click(screen.getByRole('button', { name: 'zones.save' }));
    expect(await screen.findByText('zones.invalid')).toBeTruthy();
    expect(createZone).not.toHaveBeenCalled();
  });

  it('shows the CONFLICT message from the server', async () => {
    createZone.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'PIN code 226011 already belongs to the zone "East"', {}),
    );
    renderIt();
    await screen.findByText('Central Lucknow');
    fillForm('226011');
    fireEvent.click(screen.getByRole('button', { name: 'zones.save' }));
    expect(await screen.findByText(/already belongs to the zone "East"/)).toBeTruthy();
  });

  it('deletes only when confirmed', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'zones.delete' }));
    expect(confirm).toHaveBeenCalled();
    expect(deleteZone).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'zones.delete' }));
    await waitFor(() => expect(deleteZone).toHaveBeenCalledWith(zone.id));
  });
});
