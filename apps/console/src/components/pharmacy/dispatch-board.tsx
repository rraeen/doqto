'use client';

import type { PharmacyOrderStatus, PharmacyShopOrderRow } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  getPharmacyOrdersClient,
  pharmacyOrdersKey,
  type PharmacyOrdersClient,
} from '@/lib/api/pharmacy-orders';
import {
  availableActions,
  formatRupees,
  type OrderRights,
  type ShopAction,
} from '@/lib/api/pharmacy-orders-logic';
import { usePharmacyOrderAccess } from './order-access';
import { useOrderAction } from './order-detail';
import type { OrderMessageKey } from './order-messages';
import { useOrderText } from './order-text';
import { ORDERS_POLL_MS } from './orders-screen';

const COLUMNS: { status: PharmacyOrderStatus; title: OrderMessageKey; action?: ShopAction }[] = [
  { status: 'accepted', title: 'colToPack', action: 'pack' },
  { status: 'packed', title: 'colToHand', action: 'dispatch' },
  { status: 'dispatched', title: 'colWithDoqto' },
  { status: 'ready_for_pickup', title: 'colPickup' },
];

/**
 * The shop's board is only pack and hand over: Doqto's own team delivers, so there is no rider to
 * assign and no delivery code to enter here (owner decision D3).
 */
export function PharmacyDispatchScreen({ client }: { client?: PharmacyOrdersClient }) {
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
  return <PharmacyDispatchBoard unitId={unitId} rights={rights} client={client} />;
}

export function PharmacyDispatchBoard({
  unitId,
  rights,
  client = getPharmacyOrdersClient(),
  localeOverride,
  pollMs = ORDERS_POLL_MS,
}: {
  unitId: string;
  rights: OrderRights;
  client?: PharmacyOrdersClient;
  localeOverride?: 'en' | 'hi';
  pollMs?: number;
}) {
  const m = useOrderText(localeOverride);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const run = useOrderAction(unitId, client, m, setMessage);

  return (
    <>
      <PageHeader title={m('boardTitle')} description={m('boardIntro')} />
      {message && (
        <p
          role="status"
          className={message.ok ? 'mb-4 text-sm text-success' : 'mb-4 text-sm text-danger'}
        >
          {message.text}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-4">
        {COLUMNS.map((c) => (
          <Column
            key={c.status}
            unitId={unitId}
            client={client}
            status={c.status}
            title={m(c.title)}
            rights={rights}
            pollMs={pollMs}
            m={m}
            busy={run.isPending}
            onAct={(orderId, action) => (setMessage(undefined), run.mutate({ orderId, action }))}
          />
        ))}
      </div>
    </>
  );
}

function Column({
  unitId,
  client,
  status,
  title,
  rights,
  pollMs,
  m,
  busy,
  onAct,
}: {
  unitId: string;
  client: PharmacyOrdersClient;
  status: PharmacyOrderStatus;
  title: string;
  rights: OrderRights;
  pollMs: number;
  m: ReturnType<typeof useOrderText>;
  busy: boolean;
  onAct: (orderId: string, action: ShopAction) => void;
}) {
  const q = useQuery({
    queryKey: [...pharmacyOrdersKey(unitId), 'board', status],
    queryFn: () => client.list(unitId, { status }),
    refetchInterval: pollMs,
  });
  const label = `${title}${q.data ? ` (${q.data.total})` : ''}`;
  // A pickup order is marked ready, never dispatched: the card decides by its own fulfilment.
  const forward = [
    ...new Set([
      ...availableActions(status, rights, undefined, 'delivery'),
      ...availableActions(status, rights, undefined, 'pickup'),
    ]),
  ].filter((a) => a === 'pack' || a === 'dispatch' || a === 'ready');
  return (
    <Panel title={label} aria-label={label}>
      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {m('loading')}
        </p>
      ) : q.isError ? (
        <div role="alert" className="text-sm text-danger">
          {m('error')}{' '}
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {m('retry')}
          </Button>
        </div>
      ) : q.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{m('boardEmpty')}</p>
      ) : (
        <ul className="space-y-3">
          {q.data.items.map((o) => (
            <BoardCard
              key={o.id}
              o={o}
              forward={forward.filter((a) =>
                a === 'dispatch'
                  ? o.fulfilment !== 'pickup'
                  : a === 'ready'
                    ? o.fulfilment === 'pickup'
                    : true,
              )}
              m={m}
              busy={busy}
              onAct={onAct}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function BoardCard({
  o,
  forward,
  m,
  busy,
  onAct,
}: {
  o: PharmacyShopOrderRow;
  forward: ShopAction[];
  m: ReturnType<typeof useOrderText>;
  busy: boolean;
  onAct: (orderId: string, action: ShopAction) => void;
}) {
  return (
    <li className="rounded-sm border border-line p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          {o.number}
          {o.fulfilment === 'pickup' && (
            <StatusChip tone="info" className="ml-2">
              {m('pickupBadge')}
            </StatusChip>
          )}
        </span>
        <StatusChip>{formatRupees(o.totalPaise)}</StatusChip>
      </div>
      <p className="text-ink-muted">
        {o.patientName} · {o.itemCount} {m('colItems')}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {forward.map((a) => (
          <Button key={a} size="sm" disabled={busy} onClick={() => onAct(o.id, a)}>
            {m(a)}
          </Button>
        ))}
        {o.status === 'ready_for_pickup' && (
          <Link
            href="/pharmacy/orders"
            className="inline-flex h-8 items-center px-2 text-sm font-semibold text-brand-700 hover:underline"
          >
            {m('openOrder')}
          </Link>
        )}
        <a
          href={`/pharmacy/orders/${o.id}/slip`}
          className="inline-flex h-8 items-center px-2 text-sm font-semibold text-brand-700 hover:underline"
        >
          {m('printSlip')}
        </a>
      </div>
    </li>
  );
}
