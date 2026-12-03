import type { NotificationProblem } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationsAdminClient } from '@/lib/api/admin-notifications';
import { NotificationsMonitor } from './notifications';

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

const row: NotificationProblem = {
  id: 'a'.repeat(24),
  phoneMasked: '••••5678',
  channel: 'sms',
  template: 'doctor_running_late',
  status: 'failed',
  attempts: 4,
  errorKind: 'network',
  createdAt: '2026-12-01T05:00:00.000Z',
  sendAfter: '2026-12-01T05:00:00.000Z',
  retriedAt: null,
  canRetry: true,
  retryBlock: null,
};
function fake(over: Partial<NotificationProblem> = {}) {
  const item = { ...row, ...over };
  return {
    summary: vi.fn(async () => ({
      counts: [{ status: 'failed' as const, channel: 'sms' as const, count: 7 }],
      stuck: 3,
    })),
    list: vi.fn(async () => ({ items: [item], nextCursor: null })),
    retry: vi.fn(async () => ({ ...item, status: 'queued' as const, canRetry: false })),
  } satisfies NotificationsAdminClient;
}

afterEach(cleanup);

describe('notifications monitor (AD-05)', () => {
  it('shows counts and failed messages, and switches to stuck and one channel', async () => {
    const client = fake();
    wrap(<NotificationsMonitor client={client} />);
    expect(await screen.findByRole('cell', { name: '7' })).toBeTruthy();
    expect(await screen.findByText('••••5678')).toBeTruthy();
    expect(screen.getByText('doctor_running_late')).toBeTruthy();
    expect(screen.getByText('outbox.error.network')).toBeTruthy();
    expect(client.list).toHaveBeenCalledWith({ view: 'failed', channel: undefined, cursor: null });
    fireEvent.click(screen.getByRole('tab', { name: /outbox.tab.stuck/ }));
    fireEvent.change(screen.getByLabelText('outbox.channelFilter'), { target: { value: 'sms' } });
    await waitFor(() =>
      expect(client.list).toHaveBeenCalledWith({ view: 'stuck', channel: 'sms', cursor: null }),
    );
  });

  it('retries only with a reason', async () => {
    const client = fake();
    wrap(<NotificationsMonitor client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'outbox.retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'outbox.confirm' }));
    expect(await screen.findByText('outbox.reasonShort')).toBeTruthy();
    expect(client.retry).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('outbox.reason'), {
      target: { value: ' Gateway is back ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'outbox.confirm' }));
    await waitFor(() =>
      expect(client.retry).toHaveBeenCalledWith(row.id, { reason: 'Gateway is back' }),
    );
    expect(client.retry).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('outbox.done')).toBeTruthy();
  });

  it('says why a message cannot be retried', async () => {
    wrap(<NotificationsMonitor client={fake({ canRetry: false, retryBlock: 'secret_removed' })} />);
    expect(await screen.findByText('outbox.block.secret_removed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'outbox.retry' })).toBeNull();
  });

  it('has empty and error states', async () => {
    const empty = fake();
    empty.list.mockResolvedValue({ items: [], nextCursor: null });
    wrap(<NotificationsMonitor client={empty} />);
    expect(await screen.findByText('outbox.empty')).toBeTruthy();
    cleanup();
    const broken = fake();
    broken.list.mockRejectedValue(new Error('x'));
    wrap(<NotificationsMonitor client={broken} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
