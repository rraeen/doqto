'use client';

import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_PROBLEM_VIEWS,
  NOTIFICATION_RETRY_REASON_MAX,
  NOTIFICATION_RETRY_REASON_MIN,
  NOTIFICATION_STATUSES,
  NOTIFICATION_STUCK_AFTER_MINUTES,
  type NotificationChannel,
  type NotificationProblem,
  type NotificationProblemView,
  type NotificationSummary,
} from '@doqto/shared';
import { isApiError } from '@doqto/api-client';
import { Button } from '@doqto/ui/button';
import { cn } from '@doqto/ui/cn';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { authErrorKey } from '@/lib/admin-api';
import {
  adminNotificationsKey,
  notificationsAdminClient,
  type NotificationsAdminClient,
} from '@/lib/api/admin-notifications';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** Outgoing messages: counts, then the ones that failed or are stuck (AD-05). */
export function NotificationsMonitor({
  client = notificationsAdminClient,
}: {
  client?: NotificationsAdminClient;
}) {
  const t = useT();
  const [view, setView] = useState<NotificationProblemView>('failed');
  const [channel, setChannel] = useState<NotificationChannel | ''>('');
  const [done, setDone] = useState(false);
  const summary = useQuery({
    queryKey: [...adminNotificationsKey, 'summary'],
    queryFn: () => client.summary(),
  });
  const list = useInfiniteQuery({
    queryKey: [...adminNotificationsKey, 'list', view, channel],
    queryFn: ({ pageParam }) =>
      client.list({ view, channel: channel || undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader
        title={t('areas.notifications.title')}
        description={t('areas.notifications.description')}
      />
      <Panel className="mb-4" title={t('outbox.counts')}>
        {summary.data ? (
          <Counts summary={summary.data} />
        ) : summary.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : (
          <p role="status" className="text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        )}
      </Panel>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t('areas.notifications.title')} className="flex gap-2">
          {NOTIFICATION_PROBLEM_VIEWS.map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn(
                'rounded-full border px-3 py-1 text-sm font-medium',
                view === v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink',
              )}
            >
              {t(`outbox.tab.${v}`)}
              {v === 'stuck' && summary.data ? ` (${summary.data.stuck})` : ''}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm">
          {t('outbox.channelFilter')}
          <select
            className="rounded-sm border border-line bg-white px-2 py-1"
            value={channel}
            onChange={(e) => setChannel(e.target.value as NotificationChannel | '')}
          >
            <option value="">{t('outbox.allChannels')}</option>
            {NOTIFICATION_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {t(`outbox.channel.${c}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {view === 'stuck' && (
        <p className="mb-3 text-sm text-ink-muted">
          {t('outbox.stuckHint', { minutes: NOTIFICATION_STUCK_AFTER_MINUTES })}
        </p>
      )}
      {done && (
        <p role="status" className="mb-3 text-sm text-success">
          {t('outbox.done')}
        </p>
      )}

      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : items.length === 0 ? (
        <EmptyState icon={Bell} title={t('outbox.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <Row key={n.id} n={n} client={client} onDone={setDone} />
            ))}
          </ul>
        </Panel>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('outbox.more')}
        </Button>
      )}
    </>
  );
}

function Counts({ summary }: { summary: NotificationSummary }) {
  const t = useT();
  const count = (status: string, channel: string) =>
    summary.counts.find((c) => c.status === status && c.channel === channel)?.count ?? 0;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-ink-muted">
            <th scope="col" className="py-1 pr-4 font-medium">
              {t('outbox.status')}
            </th>
            {NOTIFICATION_CHANNELS.map((c) => (
              <th key={c} scope="col" className="py-1 pr-4 text-right font-medium">
                {t(`outbox.channel.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {NOTIFICATION_STATUSES.map((s) => (
            <tr key={s} className="border-t border-line">
              <th scope="row" className="py-1 pr-4 text-left font-normal">
                {t(`outbox.statusName.${s}`)}
              </th>
              {NOTIFICATION_CHANNELS.map((c) => (
                <td key={c} className="py-1 pr-4 text-right tabular-nums">
                  {count(s, c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({
  n,
  client,
  onDone,
}: {
  n: NotificationProblem;
  client: NotificationsAdminClient;
  onDone: (done: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const retry = useMutation({
    mutationFn: () => client.retry(n.id, { reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false);
      onDone(true);
    },
    // A refusal usually means the row has moved on, so reload either way.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...adminNotificationsKey] }),
  });

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-semibold text-ink">{n.template}</span>
        <span>{t(`outbox.channel.${n.channel}`)}</span>
        <span className="text-ink-muted">{n.phoneMasked}</span>
        <StatusChip tone={n.status === 'failed' ? 'danger' : 'warning'}>
          {t(`outbox.statusName.${n.status}`)}
        </StatusChip>
        <span>{t('outbox.attempts', { n: n.attempts })}</span>
        <span className="ml-auto text-xs text-ink-muted">{when(n.createdAt)}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-ink-muted">
        <span>{n.errorKind ? t(`outbox.error.${n.errorKind}`) : t('outbox.noError')}</span>
        {n.retryBlock && <span>{t(`outbox.block.${n.retryBlock}`)}</span>}
        {n.canRetry && !open && (
          <Button
            className="ml-auto"
            onClick={() => {
              onDone(false);
              setOpen(true);
            }}
          >
            {t('outbox.retry')}
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <Field label={t('outbox.reason')} hint={t('outbox.reasonHint')}>
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                maxLength={NOTIFICATION_RETRY_REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {short && (
            <p role="alert" className="text-sm text-danger">
              {t('outbox.reasonShort')}
            </p>
          )}
          {retry.isError && (
            <p role="alert" className="text-sm text-danger">
              {isApiError(retry.error) && retry.error.code === 'CONFLICT'
                ? t('outbox.conflict')
                : t(authErrorKey(retry.error))}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              loading={retry.isPending}
              disabled={retry.isPending}
              onClick={() => {
                const tooShort = reason.trim().length < NOTIFICATION_RETRY_REASON_MIN;
                setShort(tooShort);
                if (!tooShort) retry.mutate();
              }}
            >
              {t('outbox.confirm')}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t('outbox.cancel')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
