'use client';

import type { PharmacyOrderStatus } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Checkbox } from '@doqto/ui/checkbox';
import { EmptyState } from '@doqto/ui/empty-state';
import { Input, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { cn } from '@doqto/ui/cn';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ShoppingBag } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getPharmacyOrdersClient,
  pharmacyOrdersKey,
  type PharmacyOrdersClient,
} from '@/lib/api/pharmacy-orders';
import {
  DATE_RANGES,
  SHOP_FILTER_STATUSES,
  STATUS_TONE,
  filterByDate,
  formatRupees,
  type DateRange,
  type OrderRights,
} from '@/lib/api/pharmacy-orders-logic';
import { usePharmacyOrderAccess } from './order-access';
import { OrderDetail, TimeLeft, statusKey } from './order-detail';
import type { OrderMessageKey } from './order-messages';
import { useOrderText } from './order-text';

export const ORDERS_POLL_MS = 15_000;
const SOUND_KEY = 'doqto_pharmacy_orders_sound';

/** A short two-tone beep. Browsers may block it until the person has used the page: that is fine. */
export function playNewOrderSound(): void {
  try {
    const Ctx = window.AudioContext;
    const ctx = new Ctx();
    const tone = (freq: number, start: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + 0.18);
    };
    tone(880, 0);
    tone(1175, 0.22);
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    // No audio: the badge is still there.
  }
}

/** A clock that moves every second, for the "time left" counters. */
export function useNow(fixed?: Date): Date {
  const [now, setNow] = useState(() => fixed ?? new Date());
  useEffect(() => {
    if (fixed) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [fixed]);
  return fixed ?? now;
}

/** The page: finds the pharmacy and what this role may do, then shows its orders. */
export function PharmacyOrdersScreen({ client }: { client?: PharmacyOrdersClient }) {
  const m = useOrderText();
  const { unitId, loading, rights } = usePharmacyOrderAccess();
  if (loading) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {m('loading')}
      </p>
    );
  }
  if (!unitId) {
    return (
      <p role="alert" className="text-sm text-danger">
        {m('noShop')}
      </p>
    );
  }
  if (!rights.orders) {
    return (
      <p role="alert" className="text-sm text-danger">
        {m('noAccess')}
      </p>
    );
  }
  return <PharmacyOrdersPanel unitId={unitId} rights={rights} client={client} />;
}

/** The live inbox and the open order. Works on any client (mock or real). */
export function PharmacyOrdersPanel({
  unitId,
  rights,
  client = getPharmacyOrdersClient(),
  localeOverride,
  nowOverride,
  pollMs = ORDERS_POLL_MS,
}: {
  unitId: string;
  rights: OrderRights;
  client?: PharmacyOrdersClient;
  localeOverride?: 'en' | 'hi';
  nowOverride?: Date;
  pollMs?: number;
}) {
  const m = useOrderText(localeOverride);
  const now = useNow(nowOverride);
  const [status, setStatus] = useState<PharmacyOrderStatus | ''>('');
  const [range, setRange] = useState<DateRange>('all');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string>();
  const [sound, setSound] = useState(false);

  useEffect(() => {
    // Read after the first render so the server and the browser agree on the first paint.
    const t = setTimeout(() => setSound(window.localStorage.getItem(SOUND_KEY) === '1'), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setQ(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const list = useInfiniteQuery({
    queryKey: [...pharmacyOrdersKey(unitId), 'list', status, q],
    queryFn: ({ pageParam }) =>
      client.list(unitId, {
        status: status || undefined,
        q: q.trim() || undefined,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: pollMs,
  });

  // The new-order badge: how many are waiting for an answer, whatever the filters.
  const waiting = useQuery({
    queryKey: [...pharmacyOrdersKey(unitId), 'waiting'],
    queryFn: () => client.list(unitId, { status: 'placed' }),
    refetchInterval: pollMs,
  });
  const waitingTotal = waiting.data?.total;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (waitingTotal === undefined) return;
    if (seen.current !== undefined && waitingTotal > seen.current && sound) playNewOrderSound();
    seen.current = waitingTotal;
  }, [waitingTotal, sound]);
  useEffect(() => {
    // Shown in the browser tab too, so a shop can see it from another tab.
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = waitingTotal ? `(${waitingTotal}) ${base}` : base;
    return () => {
      document.title = base;
    };
  }, [waitingTotal]);

  const rows = filterByDate(list.data?.pages.flatMap((p) => p.items) ?? [], range, now);
  const filtered = status !== '' || q.trim() !== '' || range !== 'all';

  function clearFilters() {
    setStatus('');
    setSearch('');
    setQ('');
    setRange('all');
  }
  function toggleSound(on: boolean) {
    setSound(on);
    window.localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    if (on) playNewOrderSound();
  }

  return (
    <>
      <PageHeader
        title={m('title')}
        description={m('intro')}
        actions={
          <StatusChip tone={waitingTotal ? 'warning' : 'neutral'}>
            <span aria-live="polite">
              {waitingTotal ? m('waiting', { n: waitingTotal }) : m('waitingNone')}
            </span>
          </StatusChip>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="order-search" className="mb-1 block text-xs font-medium text-ink-muted">
            {m('search')}
          </label>
          <Input
            id="order-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={m('search')}
          />
        </div>
        <div>
          <label htmlFor="order-status" className="mb-1 block text-xs font-medium text-ink-muted">
            {m('status')}
          </label>
          <select
            id="order-status"
            className={inputClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as PharmacyOrderStatus | '')}
          >
            <option value="">{m('statusAll')}</option>
            {SHOP_FILTER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {m(statusKey(s))}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="order-date" className="mb-1 block text-xs font-medium text-ink-muted">
            {m('date')}
          </label>
          <select
            id="order-date"
            className={inputClass}
            value={range}
            onChange={(e) => setRange(e.target.value as DateRange)}
          >
            {DATE_RANGES.map((r) => (
              <option key={r} value={r}>
                {m(
                  `date${r === 'all' ? 'All' : r === 'today' ? 'Today' : '7d'}` as OrderMessageKey,
                )}
              </option>
            ))}
          </select>
        </div>
        <Checkbox
          checked={sound}
          onChange={(e) => toggleSound(e.target.checked)}
          label={m('sound')}
        />
      </div>
      <p className="mb-3 text-xs text-ink-muted">
        {m('refreshing')}
        {range !== 'all' && ` · ${m('dateNote')}`}
      </p>

      <div className={cn('grid gap-4', openId && 'lg:grid-cols-2')}>
        <Panel>
          {list.isPending ? (
            <p role="status" className="text-sm text-ink-muted">
              {m('loading')}
            </p>
          ) : list.isError ? (
            <div role="alert" className="text-sm text-danger">
              {m('error')}{' '}
              <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
                {m('retry')}
              </Button>
            </div>
          ) : rows.length === 0 ? (
            filtered ? (
              <EmptyState
                icon={ShoppingBag}
                title={m('noMatch')}
                action={
                  <Button variant="outline" onClick={clearFilters}>
                    {m('clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState icon={ShoppingBag} title={m('empty')} description={m('emptyHint')} />
            )
          ) : (
            <>
              <div className="relative overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="py-2 pr-3">{m('colOrder')}</th>
                      <th className="py-2 pr-3">{m('colPatient')}</th>
                      <th className="py-2 pr-3 text-right">{m('colTotal')}</th>
                      <th className="py-2 pr-3">{m('colStatus')}</th>
                      <th className="py-2">{m('colTime')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={r.id} className={cn(openId === r.id && 'bg-brand-50')}>
                        <td className="py-3 pr-3">
                          <button
                            type="button"
                            aria-label={m('open', { number: r.number })}
                            aria-current={openId === r.id ? 'true' : undefined}
                            onClick={() => setOpenId(r.id)}
                            className="font-semibold text-brand-700 hover:underline focus-visible:underline"
                          >
                            {r.number}
                          </button>
                          <div className="text-xs text-ink-muted">
                            {new Intl.DateTimeFormat('en-IN', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }).format(new Date(r.placedAt))}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          {r.patientName}
                          <div className="text-xs text-ink-muted">
                            {r.itemCount} {m('colItems')}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-right tabular-nums">
                          {formatRupees(r.totalPaise)}
                        </td>
                        <td className="py-3 pr-3">
                          <StatusChip tone={STATUS_TONE[r.status]}>
                            {m(statusKey(r.status))}
                          </StatusChip>
                          {r.fulfilment === 'pickup' && (
                            <StatusChip tone="info" className="ml-1">
                              {m('pickupBadge')}
                            </StatusChip>
                          )}
                        </td>
                        <td className="py-3 text-sm">
                          {r.status === 'placed' ? (
                            <TimeLeft respondBy={r.respondBy} now={now} m={m} />
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {list.hasNextPage && (
                <div className="mt-3">
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    {m('loadMore')}
                  </Button>
                </div>
              )}
            </>
          )}
        </Panel>

        {openId && (
          <OrderDetail
            key={openId}
            unitId={unitId}
            orderId={openId}
            client={client}
            rights={rights}
            now={now}
            m={m}
            onClose={() => setOpenId(undefined)}
          />
        )}
      </div>
    </>
  );
}
