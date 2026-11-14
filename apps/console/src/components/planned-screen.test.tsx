import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import en from '@/i18n/messages/en';
import { PlannedScreen } from './planned-screen';

/** Looks a dotted key up in the English catalogue, so the test reads what a person would read. */
function lookup(key: string): string {
  const found = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], en);
  return typeof found === 'string' ? found : key;
}
vi.mock('@/i18n/provider', () => ({
  useT: () => (key: string, vars?: Record<string, string>) =>
    lookup(key).replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? ''),
}));

describe('a screen that is not built yet', () => {
  it('tells a pharmacy plainly it is coming soon, what works now, and shows no phase code', () => {
    render(<PlannedScreen type="pharmacy" area="orders" />);
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(screen.getByText(/staff logins already work/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/phase/i);
  });

  it('says only that it is coming soon for other services', () => {
    render(<PlannedScreen type="doctor" area="settings" />);
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Pharmacy ordering/);
  });
});
