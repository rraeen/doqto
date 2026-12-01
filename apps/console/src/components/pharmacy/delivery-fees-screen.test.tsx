import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockPharmacyDeliveryFeesClient } from '@/lib/api/pharmacy-delivery-fees';
import { moveRow, parseRows, tryDistance } from './delivery-fees-logic';
import { DeliveryFeesScreen } from './delivery-fees-screen';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));

afterEach(cleanup);

const slabs = [
  { upToKm: 2, feePaise: 2000 },
  { upToKm: 5, feePaise: 4000 },
];
const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

describe('delivery fee rows', () => {
  it('accepts ascending rows and turns rupees into paise', () => {
    const r = parseRows([
      { upToKm: '2', feeRupees: '20' },
      { upToKm: '5.5', feeRupees: '45.50' },
    ]);
    expect(r).toEqual({
      ok: true,
      slabs: [
        { upToKm: 2, feePaise: 2000 },
        { upToKm: 5.5, feePaise: 4550 },
      ],
    });
  });

  it('flags order, bad km, bad fee, empty and too many', () => {
    const bad = parseRows([
      { upToKm: '5', feeRupees: '20' },
      { upToKm: '5', feeRupees: '20.555' },
      { upToKm: 'x', feeRupees: '1' },
    ]);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.problems.map((p) => `${p.row}:${p.kind}`)).toEqual(
      expect.arrayContaining(['1:order', '1:fee', '2:km']),
    );
    expect(parseRows([])).toMatchObject({ ok: false, problems: [{ kind: 'empty' }] });
    const many = Array.from({ length: 21 }, (_, i) => ({ upToKm: String(i + 1), feeRupees: '1' }));
    expect(parseRows(many)).toMatchObject({ ok: false });
  });

  it('tries a distance, including the edge and too far', () => {
    expect(tryDistance(slabs, '2')).toEqual({ feePaise: 2000 });
    expect(tryDistance(slabs, '2.1')).toEqual({ feePaise: 4000 });
    expect(tryDistance(slabs, '5.1')).toBe('too_far');
    expect(tryDistance(slabs, '')).toBeNull();
  });

  it('moves rows and stops at the ends', () => {
    expect(moveRow([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveRow([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});

describe('DeliveryFeesScreen', () => {
  it('shows the slabs, flags a broken order, and tries a distance', async () => {
    wrap(
      <DeliveryFeesScreen client={createMockPharmacyDeliveryFeesClient({ delayMs: 0, slabs })} />,
    );
    expect(
      ((await screen.findByLabelText('Distance up to, row 2 (km)')) as HTMLInputElement).value,
    ).toBe('5');
    expect(screen.getByText('Farthest delivery: 5 km')).toBeTruthy();
    expect(screen.getByText('Not set yet. A starting fee is in use.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Distance (km)'), { target: { value: '3' } });
    expect(screen.getByRole('status').textContent).toContain('Delivery fee: ₹40.00');
    fireEvent.change(screen.getByLabelText('Distance (km)'), { target: { value: '9' } });
    expect(screen.getByRole('status').textContent).toContain('Doqto does not deliver this far.');

    fireEvent.change(screen.getByLabelText('Distance up to, row 2 (km)'), {
      target: { value: '1' },
    });
    expect(screen.getByRole('alert').textContent).toContain('Row 2: each distance must be more');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks to confirm, then saves and shows who and when', async () => {
    const client = createMockPharmacyDeliveryFeesClient({ delayMs: 0, slabs });
    const save = vi.spyOn(client, 'save');
    wrap(<DeliveryFeesScreen client={client} />);
    await screen.findByLabelText('Fee, row 1 (Rs)');
    fireEvent.change(screen.getByLabelText('Fee, row 1 (Rs)'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText('Change the delivery fees for every pharmacy?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, save' }));
    expect(screen.getByText('Write at least 5 characters.')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'City rate change' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, save' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        [
          { upToKm: 2, feePaise: 2500 },
          { upToKm: 5, feePaise: 4000 },
        ],
        'City rate change',
      ),
    );
    expect(await screen.findByText(/Last updated .* by Doqto admin/)).toBeTruthy();
  });

  it('adds and removes rows, keeping at least one', async () => {
    wrap(
      <DeliveryFeesScreen client={createMockPharmacyDeliveryFeesClient({ delayMs: 0, slabs })} />,
    );
    await screen.findByLabelText('Fee, row 1 (Rs)');
    fireEvent.click(screen.getByRole('button', { name: 'Add a distance' }));
    expect((screen.getByLabelText('Distance up to, row 3 (km)') as HTMLInputElement).value).toBe(
      '10',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 2' }));
    expect(
      (screen.getByRole('button', { name: 'Remove row 1' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
