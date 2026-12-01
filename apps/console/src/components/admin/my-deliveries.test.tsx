import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MyDeliveriesClient } from '@/lib/api/my-deliveries';
import { MyDeliveries } from './my-deliveries';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

const order = {
  id: 'a'.repeat(24),
  number: 'PH-1',
  shopName: 'City Medicals',
  shopPhone: '+919800000000',
  area: 'Hazratganj',
  pincode: '226001',
  status: 'out_for_delivery' as const,
  cashToCollectPaise: 5000,
  patientPhone: '+919876543210',
  addressLine: '12 Road, Lucknow',
  otpLocked: false,
};

function client(fail = vi.fn().mockResolvedValue({})): MyDeliveriesClient {
  return {
    list: async () => ({ claimEnabled: false, items: [order] }),
    day: async () => ({ date: '2026-11-28', delivered: 2, cashCollectedPaise: 5000, cashWithMePaise: 5000 }),
    pickedUp: vi.fn(),
    deliver: vi.fn(),
    fail,
  };
}

describe('my deliveries (DL-04, DL-08)', () => {
  it('shows the run card and the day summary, with no sideways table', async () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MyDeliveries client={client()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('PH-1')).toBeTruthy();
    expect(screen.getByText('City Medicals')).toBeTruthy();
    expect(screen.getByText('+919800000000')).toBeTruthy();
    expect(screen.getByText(/Hazratganj/)).toBeTruthy();
    expect(screen.getByText('pharmacyDelivery.st_out_for_delivery')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'run.navigate' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'run.call' }).getAttribute('href')).toBe('tel:+919876543210');
    expect(screen.getByRole('button', { name: 'run.delivered' })).toBeTruthy();
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('.overflow-x-hidden')).toBeTruthy();
  });

  it('sends a failed delivery back with a reason (DL-07)', async () => {
    const fail = vi.fn().mockResolvedValue({});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MyDeliveries client={client(fail)} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'run.couldNot' }));
    const buttons = await screen.findAllByRole('button', { name: 'run.couldNot' });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(fail).toHaveBeenCalledWith(order.id, 'nobody_home'));
  });
});
