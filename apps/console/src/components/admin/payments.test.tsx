import type { AdminPaymentDetail, AdminPaymentPage } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaymentsAdminClient } from '@/lib/api/admin-payments';
import { PaymentDetail, PaymentList } from './payments';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const ID = 'a'.repeat(24);
const row = {
  id: ID,
  status: 'refund_pending' as const,
  owed: true,
  gateway: 'demo' as const,
  amountPaise: 1500,
  refundedPaise: 0,
  createdAt: '2026-11-10T06:00:00.000Z',
  appointmentDate: '2026-11-12',
  doctorName: 'Dr Meera Shah',
  clinicName: 'Pune Clinic',
  isDemo: true,
};
const page: AdminPaymentPage = {
  items: [row],
  nextCursor: null,
  totals: {
    count: 4,
    collectedPaise: 6000,
    refundedPaise: 1500,
    refundAtGatewayPaise: 0,
    owedPaise: 1500,
    owedCount: 1,
  },
};
const detail: AdminPaymentDetail = {
  ...row,
  currency: 'INR',
  appointmentId: 'b'.repeat(24),
  appointmentStatus: 'cancelled_by_clinic',
  gatewayOrderId: 'order_1',
  gatewayPaymentId: 'pay_1',
  signatureVerified: true,
  refundOwedReason: 'clinic_cancelled',
  refund: null,
  retryable: true,
  retryInProgress: false,
};
const refunded: AdminPaymentDetail = {
  ...detail,
  status: 'refunded',
  owed: false,
  retryable: false,
  refundOwedReason: null,
  refundedPaise: 1500,
  refund: { id: 'rfnd_1', amountPaise: 1500, reason: 'clinic_cancelled', at: row.createdAt },
};

const client = (over: Partial<PaymentsAdminClient> = {}): PaymentsAdminClient => ({
  list: async () => page,
  get: async () => detail,
  retry: async () => ({ outcome: 'refunded', payment: refunded }),
  ...over,
});

afterEach(cleanup);

describe('admin payments (AD-04)', () => {
  it('shows totals and rows, and asks again with the chosen status and day', async () => {
    const list = vi.fn(async () => page);
    wrap(<PaymentList client={client({ list })} />);
    const link = await screen.findByRole('link', { name: 'Dr Meera Shah' });
    expect(link.getAttribute('href')).toBe(`/admin/payments/${ID}`);
    expect(screen.getByText('payments.totals.collected')).toBeTruthy();
    expect(screen.getByText('₹60.00')).toBeTruthy();
    expect(screen.getByText('payments.owed')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('payments.statusLabel'), { target: { value: 'paid' } });
    fireEvent.change(screen.getByLabelText('payments.day'), { target: { value: '2026-11-10' } });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({ status: 'paid', day: '2026-11-10', cursor: null }),
    );
  });

  it('says when nothing matches and when loading fails', async () => {
    wrap(<PaymentList client={client({ list: async () => ({ ...page, items: [] }) })} />);
    expect(await screen.findByText('payments.empty')).toBeTruthy();
    cleanup();
    wrap(<PaymentList client={client({ list: () => Promise.reject(new Error('no')) })} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('retries an owed refund once per press, only with a reason', async () => {
    let finish!: () => void;
    const retry = vi.fn(
      () =>
        new Promise<{ outcome: 'refunded'; payment: AdminPaymentDetail }>((r) => {
          finish = () => r({ outcome: 'refunded', payment: refunded });
        }),
    );
    wrap(<PaymentDetail id={ID} client={client({ retry })} />);
    const button = await screen.findByRole('button', { name: 'payments.retry' });
    expect(screen.getByText('pay_1')).toBeTruthy();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('payments.reason'), {
      target: { value: 'gateway was down' },
    });
    fireEvent.click(button);
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith(ID, { reason: 'gateway was down' });
    finish();
    expect(await screen.findByText('payments.outcome.refunded')).toBeTruthy();
    expect(screen.getByText('rfnd_1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'payments.retry' })).toBeNull();
  });

  it('offers no retry when it is not allowed or one is already running', async () => {
    wrap(
      <PaymentDetail
        id={ID}
        client={client({
          get: async () => ({ ...detail, retryable: false, retryInProgress: true }),
        })}
      />,
    );
    expect(await screen.findByText('payments.sending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'payments.retry' })).toBeNull();
  });
});
