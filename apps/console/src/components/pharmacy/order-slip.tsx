'use client';

import type { PharmacyOrderStatus } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  getPharmacyOrdersClient,
  pharmacyOrdersKey,
  type PharmacyOrdersClient,
} from '@/lib/api/pharmacy-orders';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { usePharmacyOrderAccess } from './order-access';
import { useOrderText } from './order-text';

/** A slip is for an order the shop has accepted and not yet seen leave. */
export const SLIP_STATUSES: readonly PharmacyOrderStatus[] = ['accepted', 'packed', 'dispatched'];

/**
 * The packing slip: a plain page to print and put in the bag. It lists the items to pick and the
 * patient to hand it to. It never shows the delivery code or any payment detail beyond the total.
 */
export function PharmacyOrderSlip({
  orderId,
  client,
}: {
  orderId: string;
  client?: PharmacyOrdersClient;
}) {
  const m = useOrderText();
  const { unitId, loading, rights } = usePharmacyOrderAccess();
  if (loading) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {m('loading')}
      </p>
    );
  }
  if (!unitId || !rights.orders) {
    return (
      <p role="alert" className="text-sm text-danger">
        {unitId ? m('noAccess') : m('noShop')}
      </p>
    );
  }
  return <SlipBody unitId={unitId} orderId={orderId} client={client} />;
}

export function SlipBody({
  unitId,
  orderId,
  client = getPharmacyOrdersClient(),
  localeOverride,
}: {
  unitId: string;
  orderId: string;
  client?: PharmacyOrdersClient;
  localeOverride?: 'en' | 'hi';
}) {
  const m = useOrderText(localeOverride);
  const q = useQuery({
    queryKey: [...pharmacyOrdersKey(unitId), 'one', orderId],
    queryFn: () => client.get(unitId, orderId),
  });
  if (q.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {m('loading')}
      </p>
    );
  }
  if (q.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {m('error')}
      </p>
    );
  }
  const o = q.data;
  const back = (
    <Link href="/pharmacy/orders" className="text-sm font-semibold text-brand-700 hover:underline">
      {m('slipBack')}
    </Link>
  );
  if (!SLIP_STATUSES.includes(o.status)) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink-muted">{m('slipNotReady')}</p>
        {back}
      </div>
    );
  }
  return (
    <article className="mx-auto max-w-2xl bg-white p-6 text-sm print:max-w-none print:p-0">
      <div className="mb-4 flex items-center justify-between print:hidden">
        {back}
        <Button size="sm" onClick={() => window.print()}>
          {m('slipPrint')}
        </Button>
      </div>
      <h1 className="text-xl font-semibold text-ink">{m('slipTitle')}</h1>
      <p className="text-ink">{m('slipFor', { number: o.number })}</p>
      <p className="mb-4 text-ink-muted">
        {m('slipPlaced', {
          when: new Intl.DateTimeFormat('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(new Date(o.placedAt)),
        })}
      </p>
      <p className="font-medium text-ink">{o.patientName}</p>
      <p className="text-ink">{o.patientPhone}</p>
      <p className="mb-4 text-ink">
        {o.address
          ? [o.address.line1, o.address.line2, `${o.address.city} ${o.address.pincode}`]
              .filter(Boolean)
              .join(', ')
          : m('pickupOrder')}
      </p>
      <table className="w-full text-left">
        <thead className="border-b border-ink text-xs">
          <tr>
            <th className="w-10 py-1">{m('slipCheck')}</th>
            <th className="py-1">{m('items')}</th>
            <th className="py-1 text-right">{m('colQty')}</th>
            <th className="py-1 text-right">{m('colLine')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {o.items.map((i) => (
            <tr key={i.productId}>
              <td className="py-2">
                <span aria-hidden className="inline-block size-4 border border-ink" />
              </td>
              <td className="py-2">
                {i.name}
                <span className="block text-xs text-ink-muted">
                  {[i.strength, i.packSize].filter(Boolean).join(' · ')}
                </span>
              </td>
              <td className="py-2 text-right tabular-nums">{i.qty}</td>
              <td className="py-2 text-right tabular-nums">{formatRupees(i.linePaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-right font-semibold">
        {m('total')}: {formatRupees(o.bill.totalPaise)}
      </p>
      {o.note && (
        <p className="mt-3 border border-line p-2">
          <span className="font-medium">{m('note')}: </span>
          {o.note}
        </p>
      )}
      <p className="mt-8 border-t border-ink pt-1 text-xs">{m('slipTickAll')}</p>
    </article>
  );
}
