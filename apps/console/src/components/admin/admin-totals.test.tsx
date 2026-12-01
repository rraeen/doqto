import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminTotals } from './admin-totals';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));

describe('analyst totals (AN-01)', () => {
  it('shows the day totals and no link to an order', () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminTotals
          rows={[
            {
              day: '2026-11-28',
              orderCount: 4,
              revenuePaise: 7000,
              averageDeliveryMinutes: 60,
              averageApprovalMinutes: 30,
            },
          ]}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText('2026-11-28')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).not.toMatch(/[a-f0-9]{24}/);
  });
});
