'use client';

import type { PharmacyAdminOrder } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Checkbox } from '@doqto/ui/checkbox';
import { EmptyState } from '@doqto/ui/empty-state';
import { Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { cn } from '@doqto/ui/cn';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  getPharmacyDeliveryClient,
  pharmacyDeliveryKey,
  type DeliveryRow,
  type PharmacyDeliveryClient,
} from '@/lib/api/pharmacy-delivery';
import {
  DELIVERY_TABS,
  TAB_STATUS,
  isLate,
  isOtpLocked,
  isToday,
  oldestFirst,
  timeSince,
  type DeliveryTab,
} from '@/lib/api/pharmacy-delivery-logic';
import { STATUS_TONE, formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { statusLabel, useNow } from './pharmacy-delivery-shared';

export const DELIVERY_POLL_MS = 15_000;

const TAB_LABEL = {
  collect: 'pharmacyDelivery.tabCollect',
  onway: 'pharmacyDelivery.tabOnway',
  delivered: 'pharmacyDelivery.tabDelivered',
  problems: 'pharmacyDelivery.tabProblems',
  all: 'pharmacyDelivery.tabAll',
} as const;
const TAB_EMPTY = {
  collect: 'pharmacyDelivery.emptyCollect',
  onway: 'pharmacyDelivery.emptyOnway',
  delivered: 'pharmacyDelivery.emptyDelivered',
  problems: 'pharmacyDelivery.emptyProblems',
  all: 'pharmacyDelivery.emptyAll',
} as const;

/** `?ids=a,b` of the printable delivery sheet. */
export const sheetHref = (ids: readonly string[]): string =>
  `${basePath}/pharmacy-orders/sheet?ids=${ids.join(',')}`;

/**
 * The Doqto delivery queue (PH-52). Orders the shops have handed over, oldest first, with the
 * address and a tap-to-call phone; on the way; delivered today; orders whose delivery code is
 * locked; and a search of every order for support, unpaid ones included. Polled every 15 seconds.
 */
export function PharmacyDeliveryQueue({
  client = getPharmacyDeliveryClient(),
  nowOverride,
  pollMs = DELIVERY_POLL_MS,
}: {
  client?: PharmacyDeliveryClient;
  nowOverride?: Date;
  pollMs?: number;
}) {
  const t = useT();
  const now = useNow(nowOverride);
  const [tab, setTab] = useState<DeliveryTab>('collect');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const timer = setTimeout(() => setQ(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const list = useInfiniteQuery({
    queryKey: [...pharmacyDeliveryKey, 'list', tab, q],
    queryFn: ({ pageParam }) =>
      client.list({ status: TAB_STATUS[tab], q: q.trim() || undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: pollMs,
  });
  const loaded: DeliveryRow[] = list.data?.pages.flatMap((p) => p.items) ?? [];

  // Problems: the orders on the way whose delivery code is locked, found from their detail.
  const details = useQueries({
    queries:
      tab === 'problems'
        ? loaded.map((r) => ({
            queryKey: [...pharmacyDeliveryKey, 'one', r.id],
            queryFn: () => client.get(r.id),
            refetchInterval: pollMs,
          }))
        : [],
  });
  const lockedIds = new Set(
    details.flatMap((d) =>
      d.data && isOtpLocked(d.data as PharmacyAdminOrder) ? [d.data.id] : [],
    ),
  );
  const detailsPending = tab === 'problems' && details.some((d) => d.isPending);

  let rows = loaded;
  if (tab === 'collect') rows = oldestFirst(loaded);
  if (tab === 'delivered') rows = loaded.filter((r) => isToday(r.updatedAt ?? r.placedAt, now));
  if (tab === 'problems') rows = oldestFirst(loaded.filter((r) => lockedIds.has(r.id)));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const chosen = tab === 'collect' ? rows.filter((r) => selected.has(r.id)).map((r) => r.id) : [];

  return (
    <>
      <PageHeader
        title={t('areas.pharmacyOrders.title')}
        description={t('pharmacyDelivery.intro')}
      />
      <div
        role="tablist"
        aria-label={t('areas.pharmacyOrders.title')}
        className="mb-3 flex flex-wrap gap-2"
      >
        {DELIVERY_TABS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              'inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors',
              tab === k
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-line bg-white text-ink-muted hover:border-ink-muted',
            )}
          >
            {t(TAB_LABEL[k])}
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="delivery-search" className="sr-only">
            {t('pharmacyDelivery.search')}
          </label>
          <Input
            id="delivery-search"
            className="min-h-11"
            value={search}
            placeholder={t('pharmacyDelivery.search')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {tab === 'collect' && (
          <Link
            href={chosen.length > 0 ? sheetHref(chosen) : '#'}
            aria-disabled={chosen.length === 0}
            onClick={(e) => chosen.length === 0 && e.preventDefault()}
            className={cn(
              'inline-flex min-h-11 items-center rounded-sm border border-line px-4 text-sm font-semibold',
              chosen.length === 0
                ? 'pointer-events-none text-ink-muted'
                : 'text-brand-700 hover:underline',
            )}
          >
            {t('pharmacyDelivery.printSheet')}
            {chosen.length > 0 && ` (${t('pharmacyDelivery.selected', { n: chosen.length })})`}
          </Link>
        )}
      </div>
      <p className="mb-3 text-xs text-ink-muted">{t('pharmacyDelivery.refreshing')}</p>

      <Panel>
        {list.isPending || detailsPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('pharmacyDelivery.loading')}
          </p>
        ) : list.isError ? (
          <div role="alert" className="text-sm text-danger">
            {t('pharmacyDelivery.error')}{' '}
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => void list.refetch()}
            >
              {t('pharmacyDelivery.retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Truck} title={t(TAB_EMPTY[tab])} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <OrderCard
                key={r.id}
                row={r}
                now={now}
                selectable={tab === 'collect'}
                checked={selected.has(r.id)}
                onToggle={() => toggle(r.id)}
              />
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="mt-3">
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t('pharmacyDelivery.loadMore')}
            </Button>
          </div>
        )}
      </Panel>
    </>
  );
}

function OrderCard({
  row,
  now,
  selectable,
  checked,
  onToggle,
}: {
  row: DeliveryRow;
  now: Date;
  selectable: boolean;
  checked: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const since = row.updatedAt ?? row.placedAt;
  const waiting = timeSince(since, now);
  const unpaid = row.status === 'payment_pending';
  return (
    <li className="flex gap-3 py-3">
      {selectable && (
        <div className="pt-1">
          <Checkbox
            checked={checked}
            onChange={onToggle}
            label={
              <span className="sr-only">
                {t('pharmacyDelivery.select', { number: row.number })}
              </span>
            }
          />
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`${basePath}/pharmacy-orders/${row.id}`}
            aria-label={t('pharmacyDelivery.open', { number: row.number })}
            className="inline-flex min-h-11 items-center font-semibold text-brand-700 hover:underline"
          >
            {row.number}
          </Link>
          <StatusChip tone={STATUS_TONE[row.status]}>{statusLabel(t, row.status)}</StatusChip>
          {unpaid && <StatusChip tone="warning">{t('pharmacyDelivery.notPaid')}</StatusChip>}
          {row.status === 'dispatched' && isLate(since, now) && (
            <StatusChip tone="danger">{t('pharmacyDelivery.late')}</StatusChip>
          )}
        </div>
        <p className="text-sm text-ink">
          {row.shopName}
          {row.pincode && (
            <span className="text-ink-muted">
              {' '}
              · {t('pharmacyDelivery.pin', { pin: row.pincode })}
            </span>
          )}
        </p>
        <p className="text-sm text-ink-muted">
          {row.patientName} · {row.itemCount} {t('pharmacyDelivery.colItems')} ·{' '}
          {formatRupees(row.totalPaise)}
        </p>
        {row.patientPhone && (
          <a
            href={`tel:${row.patientPhone}`}
            aria-label={t('pharmacyDelivery.callLabel', { phone: row.patientPhone })}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline"
          >
            {row.patientPhone}
          </a>
        )}
        <p className="text-xs text-ink-muted">
          {t('pharmacyDelivery.colWaiting')}:{' '}
          {t('pharmacyDelivery.waiting', { time: waiting.text })}
        </p>
      </div>
    </li>
  );
}
