'use client';

import { type PharmacyDeliveryFees } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '@/i18n/provider';
import {
  getPharmacyDeliveryFeesClient,
  pharmacyDeliveryFeesKey,
  type PharmacyDeliveryFeesClient,
} from '@/lib/api/pharmacy-delivery-fees';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { moveRow, parseRows, toRows, tryDistance, type SlabRow } from './delivery-fees-logic';
import { deliveryFeesMessages, type DeliveryFeesMessageKey } from './delivery-fees-messages';

type Text = (key: DeliveryFeesMessageKey, vars?: Record<string, string | number>) => string;

function useText(): Text {
  const { locale } = useI18n();
  const messages = deliveryFeesMessages[locale === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}

/** Doqto admin: the platform delivery fee slabs, by distance. */
export function DeliveryFeesScreen({
  client = getPharmacyDeliveryFeesClient(),
}: {
  client?: PharmacyDeliveryFeesClient;
}) {
  const t = useText();
  const q = useQuery({ queryKey: pharmacyDeliveryFeesKey, queryFn: () => client.get() });
  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('loading')}
        </p>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('loadFailed')}
        </p>
      ) : (
        <Editor key={q.data.updatedAt ?? 'default'} fees={q.data} client={client} t={t} />
      )}
    </>
  );
}

function Editor({
  fees,
  client,
  t,
}: {
  fees: PharmacyDeliveryFees;
  client: PharmacyDeliveryFeesClient;
  t: Text;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<SlabRow[]>(() => toRows(fees.slabs));
  const [confirming, setConfirming] = useState(false);
  const [tryKm, setTryKm] = useState('');
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();

  const parsed = parseRows(rows);
  const problems = parsed.ok ? [] : parsed.problems;
  const save = useMutation({
    mutationFn: async () => {
      if (!parsed.ok) throw new Error('invalid');
      if (reason.trim().length < 5) throw new Error('reason');
      return client.save(parsed.slabs, reason.trim());
    },
    onSuccess: (data) => {
      setConfirming(false);
      setNote('saved');
      qc.setQueryData(pharmacyDeliveryFeesKey, data);
    },
    onError: () => {
      setConfirming(false);
      setNote('failed');
    },
  });

  const edit = (next: SlabRow[]) => {
    setRows(next);
    setNote(null);
    setConfirming(false);
  };
  const set = (i: number, patch: Partial<SlabRow>) =>
    edit(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const message = (p: (typeof problems)[number]): string => {
    const n = (p.row ?? 0) + 1;
    if (p.kind === 'km') return t('errKm', { n });
    if (p.kind === 'fee') return t('errFee', { n });
    if (p.kind === 'order') return t('errOrder', { n });
    return p.kind === 'empty' ? t('errEmpty') : t('errTooMany');
  };

  const result = parsed.ok ? tryDistance(parsed.slabs, tryKm) : null;
  const last = rows[rows.length - 1];

  return (
    <div className="space-y-4">
      <Panel>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-ink-muted">
              <th className="pb-2 font-medium">{t('colUpTo')}</th>
              <th className="pb-2 font-medium">{t('colFee')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="pr-2 pb-2">
                  <Input
                    aria-label={t('kmLabel', { n: i + 1 })}
                    inputMode="decimal"
                    value={r.upToKm}
                    onChange={(e) => set(i, { upToKm: e.target.value })}
                  />
                </td>
                <td className="pr-2 pb-2">
                  <Input
                    aria-label={t('feeLabel', { n: i + 1 })}
                    inputMode="decimal"
                    value={r.feeRupees}
                    onChange={(e) => set(i, { feeRupees: e.target.value })}
                  />
                </td>
                <td className="pb-2 whitespace-nowrap">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('upHelp', { n: i + 1 })}
                    disabled={i === 0}
                    onClick={() => edit(moveRow(rows, i, -1))}
                  >
                    <ArrowUp aria-hidden className="size-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('downHelp', { n: i + 1 })}
                    disabled={i === rows.length - 1}
                    onClick={() => edit(moveRow(rows, i, 1))}
                  >
                    <ArrowDown aria-hidden className="size-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('removeHelp', { n: i + 1 })}
                    disabled={rows.length === 1}
                    onClick={() => edit(rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button
          variant="outline"
          size="sm"
          disabled={rows.length >= 20}
          onClick={() =>
            edit([
              ...rows,
              {
                upToKm: String((Number(last?.upToKm) || 0) + 5),
                feeRupees: last?.feeRupees ?? '0',
              },
            ])
          }
        >
          <Plus aria-hidden className="size-4" /> {t('addRow')}
        </Button>
        {parsed.ok && (
          <p className="mt-3 text-sm text-ink-muted">
            {t('maxDistance', { km: parsed.slabs[parsed.slabs.length - 1]?.upToKm ?? 0 })}
          </p>
        )}
        {problems.length > 0 && (
          <ul role="alert" className="mt-3 space-y-1 text-sm text-danger">
            {problems.map((p, i) => (
              <li key={i}>{message(p)}</li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={t('tryTitle')}>
        <Field label={t('tryLabel')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              inputMode="decimal"
              value={tryKm}
              onChange={(e) => setTryKm(e.target.value)}
            />
          )}
        </Field>
        {result && (
          <p role="status" className="mt-2 text-sm text-ink">
            {result === 'too_far'
              ? t('tryTooFar')
              : t('tryResult', { fee: formatRupees(result.feePaise) })}
          </p>
        )}
      </Panel>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!parsed.ok || save.isPending} onClick={() => setConfirming(true)}>
          {save.isPending ? t('saving') : t('save')}
        </Button>
        <p className="text-sm text-ink-muted">
          {fees.updatedAt
            ? t('lastUpdated', {
                when: new Date(fees.updatedAt).toLocaleString('en-IN'),
                who: fees.updatedBy ?? '',
              })
            : t('neverUpdated')}
        </p>
        {note && (
          <p
            role="status"
            className={note === 'saved' ? 'text-sm text-ink' : 'text-sm text-danger'}
          >
            {note === 'saved' ? t('saved') : t('saveFailed')}
          </p>
        )}
      </div>

      {confirming && (
        <Panel title={t('confirmTitle')}>
          <div role="alertdialog" aria-label={t('confirmTitle')}>
            <p className="text-sm text-ink-muted">{t('confirmBody')}</p>
            <div className="mt-3">
              <Field label={t('reasonLabel')} error={reasonError}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <div className="mt-3 flex gap-2">
              <Button
                disabled={save.isPending}
                onClick={() => {
                  if (reason.trim().length < 5) {
                    setReasonError(t('reasonShort'));
                    return;
                  }
                  setReasonError(undefined);
                  save.mutate();
                }}
              >
                {t('confirmYes')}
              </Button>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                {t('confirmNo')}
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
