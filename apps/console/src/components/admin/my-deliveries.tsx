'use client';

import type { PharmacyMyDelivery } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import {
  getMyDeliveriesClient,
  myDeliveriesKey,
  type MyDeliveriesClient,
} from '@/lib/api/my-deliveries';

const FAIL = ['nobody_home', 'wrong_address', 'patient_refused', 'other'] as const;

/** One phone page of the signed-in rider's orders, sorted by area (DL-04 to DL-08). */
export function MyDeliveries({ client = getMyDeliveriesClient() }: { client?: MyDeliveriesClient }) {
  const t = useT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: myDeliveriesKey, queryFn: () => client.list(), refetchInterval: 15_000 });
  const day = useQuery({ queryKey: [...myDeliveriesKey, 'day'], queryFn: () => client.day(), refetchInterval: 15_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: myDeliveriesKey });
  return (
    <div className="overflow-x-hidden">
      <PageHeader title={t('run.title')} description={t('run.intro')} />
      {day.data && (
        <p className="mb-4 text-sm text-ink">
          {t('run.summary', {
            delivered: day.data.delivered,
            collected: formatRupees(day.data.cashCollectedPaise),
            withMe: formatRupees(day.data.cashWithMePaise),
          })}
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
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('run.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {list.data.items.map((order) => (
            <Card key={order.id} order={order} client={client} onDone={() => void refresh()} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Card({
  order,
  client,
  onDone,
}: {
  order: PharmacyMyDelivery;
  client: MyDeliveriesClient;
  onDone: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<'deliver' | 'fail' | null>(null);
  const [otp, setOtp] = useState('');
  const [cash, setCash] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [reason, setReason] = useState<(typeof FAIL)[number]>('nobody_home');
  const [error, setError] = useState<string>();
  const place = order.addressLine
    ? `${order.addressLine} ${order.pincode}`
    : `${order.area} ${order.pincode}`;
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
  const pickedUp = useMutation({
    mutationFn: () => client.pickedUp(order.id),
    onSuccess: onDone,
    onError: () => setError(t('run.failed')),
  });
  const deliver = useMutation({
    mutationFn: () =>
      client.deliver(order.id, {
        otp,
        ...(order.cashToCollectPaise != null
          ? { cashCollectedPaise: Math.round(Number(cash) * 100) }
          : {}),
        ...(receivedBy.trim() ? { receivedBy: receivedBy.trim() } : {}),
      }),
    onSuccess: onDone,
    onError: () => setError(t('run.failed')),
  });
  const fail = useMutation({
    mutationFn: () => client.fail(order.id, reason),
    onSuccess: onDone,
    onError: () => setError(t('run.failed')),
  });
  return (
    <li className="rounded-sm border border-line bg-white p-4">
      <p className="text-lg font-semibold text-ink">{order.number}</p>
      <p className="text-sm text-ink">{order.shopName}</p>
      <p className="text-sm text-ink">{order.shopPhone}</p>
      <p className="text-sm text-ink-muted">
        {order.area} · {order.pincode}
      </p>
      <p className="text-sm text-ink">
        {order.status === 'dispatched'
          ? t('pharmacyDelivery.st_dispatched')
          : t('pharmacyDelivery.st_out_for_delivery')}
      </p>
      <p className="text-sm text-ink">
        {order.cashToCollectPaise != null
          ? t('run.cash', { amount: formatRupees(order.cashToCollectPaise) })
          : t('run.online')}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {order.status === 'dispatched' && (
          <Button className="min-h-12" disabled={pickedUp.isPending} onClick={() => pickedUp.mutate()}>
            {t('run.pickedUp')}
          </Button>
        )}
        <a className="inline-flex min-h-12 items-center justify-center rounded-sm border border-line px-3 text-sm font-medium text-ink" href={maps}>
          {t('run.navigate')}
        </a>
        {order.patientPhone && (
          <a className="inline-flex min-h-12 items-center justify-center rounded-sm border border-line px-3 text-sm font-medium text-ink" href={`tel:${order.patientPhone}`}>
            {t('run.call')}
          </a>
        )}
        {order.status === 'out_for_delivery' && (
          <Button className="min-h-12" onClick={() => setOpen(open === 'deliver' ? null : 'deliver')}>
            {t('run.delivered')}
          </Button>
        )}
        <Button className="min-h-12" variant="outline" onClick={() => setOpen(open === 'fail' ? null : 'fail')}>
          {t('run.couldNot')}
        </Button>
      </div>
      {open === 'deliver' && (
        <div className="mt-3 space-y-2">
          <Field label={t('run.otp')}>
            {({ id }) => (
              <Input id={id} inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} />
            )}
          </Field>
          {order.cashToCollectPaise != null && (
            <Field label={t('run.cashLabel')}>
              {({ id }) => (
                <Input id={id} inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
              )}
            </Field>
          )}
          <Field label={t('run.receivedBy')}>
            {({ id }) => (
              <Input id={id} value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} />
            )}
          </Field>
          <Button className="min-h-12 w-full" disabled={deliver.isPending} onClick={() => deliver.mutate()}>
            {t('run.delivered')}
          </Button>
        </div>
      )}
      {open === 'fail' && (
        <div className="mt-3 space-y-2">
          <Field label={t('run.failReason')}>
            {({ id }) => (
              <select id={id} className="w-full rounded-sm border border-line bg-white px-3 py-2" value={reason} onChange={(e) => setReason(e.target.value as (typeof FAIL)[number])}>
                {FAIL.map((item) => (
                  <option key={item} value={item}>
                    {t(`run.fail.${item}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button className="min-h-12 w-full" variant="outline" disabled={fail.isPending} onClick={() => fail.mutate()}>
            {t('run.couldNot')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </li>
  );
}
