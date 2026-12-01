'use client';

import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { assignOrders, listRiders, listZoneQueue, releaseOrder, zoneQueueKey } from '@/lib/admin-api';

/** Dispatched orders in the caller's zones, oldest first, and the assign action (ZN-07, DP-01 to DP-03). */
export function ZoneQueue() {
  const t = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: zoneQueueKey, queryFn: listZoneQueue });
  const [picked, setPicked] = useState<string[]>([]);
  const [rider, setRider] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<string>();
  const rows = q.data?.items ?? [];
  const chosen = rows.filter((row) => picked.includes(row.orderNumber));
  const mixed = new Set(chosen.map((row) => row.pincode)).size > 1;
  const riders = useQuery({
    queryKey: ['admin', 'dispatch', 'riders', picked[0]],
    queryFn: () => listRiders(picked[0]!),
    enabled: picked.length > 0 && !mixed,
  });
  const runSize = riders.data?.runSize ?? 8;
  const tooMany = picked.length > runSize;

  function toggle(number: string) {
    setPicked((cur) => (cur.includes(number) ? cur.filter((n) => n !== number) : [...cur, number]));
    setNote(undefined);
  }
  const assign = useMutation({
    mutationFn: () => assignOrders(picked, rider, reason.trim() || undefined),
    onSuccess: async () => {
      setPicked([]);
      setReason('');
      setNote(t('queue.assigned'));
      await qc.invalidateQueries({ queryKey: zoneQueueKey });
    },
    onError: () => setNote(t('queue.assignFailed')),
  });
  const release = useMutation({
    mutationFn: () => releaseOrder(picked[0]!, reason.trim()),
    onSuccess: async () => {
      setPicked([]);
      setReason('');
      setNote(t('queue.released'));
      await qc.invalidateQueries({ queryKey: zoneQueueKey });
    },
    onError: () => setNote(t('queue.assignFailed')),
  });

  return (
    <>
      <PageHeader title={t('areas.dispatch.title')} description={t('areas.dispatch.description')} />
      <Panel>
        {q.isPending ? (
          <p role="status" className="p-4 text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        ) : q.isError ? (
          <p role="alert" className="p-4 text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">{t('queue.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">{t('queue.pick')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.order')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.shop')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.area')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.pin')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.age')}</th>
                  <th className="px-4 py-2 font-semibold">{t('queue.pay')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr
                    key={row.orderNumber}
                    data-overdue={row.overdue ? 'yes' : 'no'}
                    className={row.overdue ? 'bg-danger/10' : undefined}
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={row.orderNumber}
                        checked={picked.includes(row.orderNumber)}
                        onChange={() => toggle(row.orderNumber)}
                      />
                    </td>
                    <td className="px-4 py-3 font-semibold text-ink">{row.orderNumber}</td>
                    <td className="px-4 py-3 text-ink">{row.shopName}</td>
                    <td className="px-4 py-3 text-ink-muted">{row.area}</td>
                    <td className="px-4 py-3 text-ink-muted">{row.pincode}</td>
                    <td className="py-3 px-4 tabular-nums text-ink">{row.ageMinutes}</td>
                    <td className="px-4 py-3 text-ink">
                      {row.payMode === 'cash' ? t('queue.cash') : t('queue.online')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {picked.length > 0 && (
        <Panel title={t('queue.assignTitle')} className="mt-4">
          <div className="space-y-3 p-4 text-sm">
            {mixed && (
              <p role="alert" className="text-danger">
                {t('queue.differentZones')}
              </p>
            )}
            {tooMany && (
              <p role="alert" className="text-danger">
                {t('queue.tooMany', { max: runSize })}
              </p>
            )}
            <Field label={t('queue.rider')}>
              {({ id }) => (
                <select
                  id={id}
                  className="w-full rounded-sm border border-line bg-white px-3 py-2"
                  value={rider}
                  onChange={(e) => setRider(e.target.value)}
                >
                  <option value="">{t('queue.riderEmpty')}</option>
                  {(riders.data?.items ?? []).map((person) => (
                    <option key={person.accountId} value={person.accountId}>
                      {person.name} ({person.openOrders})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('queue.reason')}>
              {({ id }) => (
                <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!rider || mixed || tooMany || assign.isPending}
                onClick={() => assign.mutate()}
              >
                {t('queue.assign')}
              </Button>
              <Button
                variant="outline"
                disabled={picked.length !== 1 || reason.trim().length < 5 || release.isPending}
                onClick={() => release.mutate()}
              >
                {t('queue.release')}
              </Button>
            </div>
            {note && <p role="status">{note}</p>}
          </div>
        </Panel>
      )}
    </>
  );
}
