import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoneQueue } from './zone-queue';

const listZoneQueue = vi.fn();

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));
vi.mock('@/lib/admin-api', () => ({
  zoneQueueKey: ['admin', 'dispatch'],
  listZoneQueue: () => listZoneQueue(),
}));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ZoneQueue />
    </QueryClientProvider>,
  );
}

describe('zone queue (ZN-07)', () => {
  beforeEach(() => listZoneQueue.mockReset());

  it('highlights an order waiting more than 30 minutes and shows cash or online', async () => {
    listZoneQueue.mockResolvedValue({
      items: [
        {
          orderNumber: 'PH-1',
          shopName: 'City Medicals',
          area: 'Hazratganj',
          pincode: '226001',
          ageMinutes: 31,
          payMode: 'cash',
          overdue: true,
        },
        {
          orderNumber: 'PH-2',
          shopName: 'North Medicals',
          area: 'Aliganj',
          pincode: '226024',
          ageMinutes: 10,
          payMode: 'online',
          overdue: false,
        },
      ],
    });
    renderIt();
    const late = await screen.findByText('PH-1');
    expect(late.closest('tr')?.getAttribute('data-overdue')).toBe('yes');
    expect(screen.getByText('PH-2').closest('tr')?.getAttribute('data-overdue')).toBe('no');
    expect(screen.getByText('queue.cash')).toBeTruthy();
    expect(screen.getByText('queue.online')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
