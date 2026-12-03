import type { PlatformSettings, UpdatePlatformSettingsRequest } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsAdminClient } from '@/lib/api/admin-settings';
import { PlatformSettingsScreen } from './platform-settings';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const empty = {
  supportPhone: null,
  supportEmail: null,
  pharmacyPaymentWindowMinutes: null,
  labPaymentWindowMinutes: null,
};
const data: PlatformSettings = {
  status: { providerMode: 'demo', features: [{ key: 'labReports', on: false }] },
  values: { ...empty, labPaymentWindowMinutes: 20 },
  defaults: { pharmacyPaymentWindowMinutes: 15, labPaymentWindowMinutes: 15 },
  history: [
    {
      at: '2026-12-01T05:00:00.000Z',
      by: 'Ann',
      reason: 'Longer lab window',
      before: empty,
      after: { ...empty, labPaymentWindowMinutes: 20 },
    },
  ],
};
const fake = () => ({
  get: vi.fn(async () => data),
  save: vi.fn(async (_b: UpdatePlatformSettingsRequest) => data),
}) satisfies SettingsAdminClient;

afterEach(cleanup);
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('platform settings (AD-06)', () => {
  it('shows the switches, the saved values and the history', async () => {
    wrap(<PlatformSettingsScreen client={fake()} />);
    expect(await screen.findByText('platformSettings.feature.labReports')).toBeTruthy();
    expect(screen.getByText('platformSettings.off')).toBeTruthy();
    expect(screen.getByText('platformSettings.mode.demo')).toBeTruthy();
    expect(
      (screen.getByLabelText(/platformSettings\.labPaymentWindowMinutes/) as HTMLInputElement).value,
    ).toBe('20');
    expect(screen.getByText(/Longer lab window/)).toBeTruthy();
  });

  it('needs a reason and values inside the limits before saving', async () => {
    const client = fake();
    wrap(<PlatformSettingsScreen client={client} />);
    await screen.findByText('platformSettings.off');
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'platformSettings.save' }));
    save();
    expect(screen.getByRole('alert').textContent).toBe('platformSettings.invalid.reason');
    type(/platformSettings\.reason/, 'New helpline');
    type(/platformSettings\.pharmacyPaymentWindowMinutes/, '90');
    save();
    expect(screen.getByRole('alert').textContent).toBe(
      'platformSettings.invalid.pharmacyPaymentWindowMinutes',
    );
    expect(client.save).not.toHaveBeenCalled();
    type(/platformSettings\.pharmacyPaymentWindowMinutes/, '30');
    type(/platformSettings\.supportPhone/, '+91 98765 43210');
    save();
    await waitFor(() =>
      expect(client.save).toHaveBeenCalledWith({
        ...empty,
        supportPhone: '+91 98765 43210',
        pharmacyPaymentWindowMinutes: 30,
        labPaymentWindowMinutes: 20,
        reason: 'New helpline',
      }),
    );
    expect(await screen.findByText('platformSettings.saved')).toBeTruthy();
  });

  it('says when it cannot load', async () => {
    const client = { ...fake(), get: vi.fn(async () => Promise.reject(new Error('x'))) };
    wrap(<PlatformSettingsScreen client={client} />);
    expect((await screen.findByRole('alert')).textContent).toBe('common.somethingWrong');
  });
});
