import type { LabNumbers } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LabNumbersScreen } from './lab-numbers';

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

const figures = {
  bookingCount: 4,
  averageAnswerMinutes: 20,
  expiredCount: 1,
  expiredPercent: 25,
};
const data: LabNumbers = {
  labs: [{ unitId: 'b'.repeat(24), labName: 'North Lab', zoneId: 'none', zoneName: '', ...figures }],
  zones: [
    {
      zoneId: 'none',
      zoneName: '',
      bookingCount: 0,
      averageAnswerMinutes: null,
      expiredCount: 0,
      expiredPercent: null,
    },
  ],
};

afterEach(cleanup);

describe('lab numbers (LB-24)', () => {
  it('shows a table by lab and one by zone, with "No zone" for labs outside every zone', async () => {
    wrap(<LabNumbersScreen load={async () => data} />);
    const [byLab, byZone] = await screen.findAllByRole('table');
    const lab = within(byLab!).getByRole('row', { name: /North Lab/ });
    expect(within(lab).getByText('labNumbers.noZone')).toBeTruthy();
    expect(within(lab).getByText('20')).toBeTruthy();
    expect(within(lab).getByText('25% (1)')).toBeTruthy();
    const zone = within(byZone!).getByRole('row', { name: /labNumbers.noZone/ });
    expect(within(zone).getAllByText('labNumbers.none')).toHaveLength(2);
  });

  it('says so when there is no lab', async () => {
    wrap(<LabNumbersScreen load={async () => ({ labs: [], zones: [] })} />);
    expect(await screen.findByText('labNumbers.empty')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
