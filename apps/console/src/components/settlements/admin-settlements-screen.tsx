'use client';

import { PHARMACY_SETTLEMENT_REFERENCE_REGEX, type PharmacySettlementStatus } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  adminPharmacySettlementsKey,
  getAdminPharmacySettlementsClient,
  type AdminPharmacySettlementsClient,
} from '@/lib/api/pharmacy-settlements';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { Lines, StatusBadge, Totals, downloadCsv } from './settlement-parts';
import { useSettlementText } from './settlement-text';

const today = () => new Date().toISOString().slice(0, 10);

/** Doqto staff: make the weekly statements, filter them, download the payout file. */
export function AdminSettlementsScreen({
  client = getAdminPharmacySettlementsClient(),
}: {
  client?: AdminPharmacySettlementsClient;
}) {
  const t = useSettlementText();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PharmacySettlementStatus | undefined>('pending');
  const [periodTo, setPeriodTo] = useState(today());
  const [unitId, setUnitId] = useState('');
  const [note, setNote] = useState('');

  const list = useQuery({
    queryKey: [...adminPharmacySettlementsKey, 'list', status],
    queryFn: () => client.list({ status }),
  });
  const done = () => qc.invalidateQueries({ queryKey: adminPharmacySettlementsKey });
  const all = useMutation({
    mutationFn: () => client.generateAll(periodTo),
    onSuccess: (r) => {
      setNote(
        t('generateDone', { created: r.created, exists: r.exists, carried: r.carriedForward }),
      );
      void done();
    },
  });
  const one = useMutation({
    mutationFn: () => client.generate(unitId.trim(), periodTo),
    onSuccess: (r) => {
      setNote(t('generateOneDone', { status: r.status }));
      void done();
    },
  });

  return (
    <>
      <PageHeader
        title={t('adminTitle')}
        description={t('adminIntro')}
        actions={
          <Button
            variant="outline"
            onClick={async () => downloadCsv(await client.exportCsv('pending'), 'payouts.csv')}
          >
            {t('payoutCsv')}
          </Button>
        }
      />
      <Panel className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('periodTo')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                type="date"
                value={periodTo}
                onChange={(e) => setPeriodTo(e.target.value)}
              />
            )}
          </Field>
          <Button onClick={() => all.mutate()} disabled={all.isPending || !periodTo}>
            {t('generateAll')}
          </Button>
          <Field label={t('shopId')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
              />
            )}
          </Field>
          <Button
            variant="outline"
            onClick={() => one.mutate()}
            disabled={one.isPending || !periodTo || unitId.trim().length !== 24}
          >
            {t('generateOne')}
          </Button>
        </div>
        {note && (
          <p role="status" className="mt-2 text-sm text-ink-muted">
            {note}
          </p>
        )}
      </Panel>
      <div role="group" className="mb-3 flex gap-2">
        {([undefined, 'pending', 'paid'] as const).map((s) => (
          <Button
            key={s ?? 'all'}
            size="sm"
            variant={s === status ? 'primary' : 'outline'}
            aria-pressed={s === status}
            onClick={() => setStatus(s)}
          >
            {s === undefined ? t('filterAll') : t(s === 'paid' ? 'statusPaid' : 'statusPending')}
          </Button>
        ))}
      </div>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('error')}
        </p>
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={Wallet} title={t('empty')} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-muted">
              <tr>
                <th className="py-1 pr-3">{t('colStatement')}</th>
                <th className="py-1 pr-3">{t('colShop')}</th>
                <th className="py-1 pr-3">{t('colPeriod')}</th>
                <th className="py-1 pr-3 text-right">{t('colNet')}</th>
                <th className="py-1 pr-3">{t('colStatus')}</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className="py-2 pr-3">{s.number}</td>
                  <td className="py-2 pr-3">{s.shopName}</td>
                  <td className="py-2 pr-3">
                    {s.periodFrom} – {s.periodTo}
                  </td>
                  <td className="py-2 pr-3 text-right">{formatRupees(s.netPaise)}</td>
                  <td className="py-2 pr-3">
                    <StatusBadge status={s.status} t={t} />
                  </td>
                  <td className="py-2">
                    <Link
                      className="text-brand-700 underline"
                      href={`/admin/pharmacy-settlements/${s.id}`}
                    >
                      {t('open')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** One statement for staff, with the form that records the payout reference. */
export function AdminSettlementDetail({
  id,
  client = getAdminPharmacySettlementsClient(),
}: {
  id: string;
  client?: AdminPharmacySettlementsClient;
}) {
  const t = useSettlementText();
  const qc = useQueryClient();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const q = useQuery({
    queryKey: [...adminPharmacySettlementsKey, 'one', id],
    queryFn: () => client.get(id),
  });
  const pay = useMutation({
    mutationFn: () => client.pay(id, reference.trim()),
    onSuccess: () => {
      setNote(t('payDone'));
      void qc.invalidateQueries({ queryKey: adminPharmacySettlementsKey });
    },
    onError: (e) => setNote(e instanceof Error ? e.message : t('error')),
  });
  if (q.isPending)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('loading')}
      </p>
    );
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        {t('error')}
      </p>
    );
  const s = q.data;
  const valid = PHARMACY_SETTLEMENT_REFERENCE_REGEX.test(reference.trim());
  return (
    <>
      <PageHeader
        title={s.number}
        description={`${s.shopName} · ${s.periodFrom} – ${s.periodTo}`}
        actions={<StatusBadge status={s.status} t={t} />}
      />
      <Totals s={s} t={t} />
      {s.status === 'pending' && (
        <Panel className="mt-4">
          <Field
            label={t('reference')}
            hint={t('payHelp')}
            error={reference && !valid ? t('refInvalid') : undefined}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            )}
          </Field>
          <Button className="mt-3" disabled={!valid || pay.isPending} onClick={() => pay.mutate()}>
            {t('payConfirm')}
          </Button>
        </Panel>
      )}
      {note && (
        <p role="status" className="mt-2 text-sm text-ink-muted">
          {note}
        </p>
      )}
      <Lines lines={s.lines} t={t} />
      <p className="mt-4">
        <Link className="text-sm text-brand-700 underline" href="/admin/pharmacy-settlements">
          {t('back')}
        </Link>
      </p>
    </>
  );
}
