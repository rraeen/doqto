'use client';

import type { LabConsoleBooking } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { inputClass } from '@doqto/ui/input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TestTube } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n/provider';
import { canOpenArea, isFieldCollector } from '@/lib/app-config';
import {
  assignLabCollector,
  getLabCollectors,
  labBookingsKey,
  labCollectorsKey,
  progressLabBooking,
} from '@/lib/lab-api';
import { BookingFacts, useLabBookings, useLabErrorText, useLabUnit } from './lab-shared';

const REASONS = ['notHome', 'address', 'refused', 'other'] as const;
type Reason = (typeof REASONS)[number];

function CollectionRow({
  b,
  unitId,
  collectors,
  canCollect,
  canAssign,
}: {
  b: LabConsoleBooking;
  unitId: string;
  collectors: { accountId: string; name: string }[];
  canCollect: boolean;
  canAssign: boolean;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const errorText = useLabErrorText();
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState<Reason | ''>('');
  const [note, setNote] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: labBookingsKey(unitId) });
  const fail = (err: unknown) => setMessage({ ok: false, text: errorText(err) });

  const assign = useMutation({
    mutationFn: (accountId: string | null) => assignLabCollector(unitId, b.id, accountId),
    onSuccess: async () => {
      await refresh();
      setMessage({ ok: true, text: t('lab.collection.done') });
    },
    onError: fail,
  });
  const step = useMutation({
    mutationFn: (input: { step: 'arrived' | 'collected' | 'no_show'; reason?: string }) =>
      progressLabBooking(unitId, b.id, input.step, input.reason),
    onSuccess: async () => {
      await refresh();
      setAsking(false);
      setMessage({ ok: true, text: t('lab.collection.done') });
    },
    onError: fail,
  });

  /** The reason the patient will read: a chosen one, or the collector's own words. */
  function sendReason() {
    const text =
      reason === 'other'
        ? note.trim()
        : reason
          ? t(('lab.collection.reasons.' + reason) as Parameters<typeof t>[0])
          : '';
    if (text.length < 3) {
      setMessage({ ok: false, text: t('lab.collection.errReason') });
      return;
    }
    step.mutate({ step: 'no_show', reason: text });
  }

  const busy = step.isPending || assign.isPending;
  const arrivedTime = b.arrivedAt
    ? new Date(b.arrivedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <li className="space-y-3 py-4">
      <BookingFacts b={b} />
      {arrivedTime && (
        <p className="text-sm font-medium text-success">
          {t('lab.collection.arrivedAt', { time: arrivedTime })}
        </p>
      )}
      {canAssign && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-ink-muted" htmlFor={`assign-${b.id}`}>
            {t('lab.collection.assign')}
          </label>
          <select
            id={`assign-${b.id}`}
            className={inputClass + ' max-w-56'}
            value={b.assignedTo?.accountId ?? ''}
            disabled={!canCollect || b.status !== 'accepted' || assign.isPending}
            onChange={(e) => assign.mutate(e.target.value || null)}
          >
            <option value="">{t('lab.collection.unassigned')}</option>
            {collectors.map((c) => (
              <option key={c.accountId} value={c.accountId}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {canCollect && b.status === 'accepted' && !asking && (
        <div className="grid gap-2 sm:grid-cols-3">
          {!b.arrivedAt && (
            <Button
              size="lg"
              variant="outline"
              disabled={busy}
              loading={step.isPending && step.variables?.step === 'arrived'}
              onClick={() => step.mutate({ step: 'arrived' })}
            >
              {t('lab.collection.arrived')}
            </Button>
          )}
          <Button
            size="lg"
            disabled={busy}
            loading={step.isPending && step.variables?.step === 'collected'}
            onClick={() => step.mutate({ step: 'collected' })}
          >
            {t('lab.collection.collected')}
          </Button>
          <Button size="lg" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
            {t('lab.collection.couldNot')}
          </Button>
        </div>
      )}
      {asking && (
        <div
          role="radiogroup"
          aria-labelledby={`why-${b.id}`}
          className="space-y-2 rounded-md bg-surface p-3"
        >
          <p id={`why-${b.id}`} className="text-sm font-semibold text-ink">
            {t('lab.collection.reasonTitle')}
          </p>
          <p className="text-xs text-ink-muted">{t('lab.collection.reasonHint')}</p>
          {REASONS.map((r) => (
            <label key={r} className="flex min-h-11 items-center gap-3 text-sm text-ink">
              <input
                type="radio"
                name={`reason-${b.id}`}
                checked={reason === r}
                onChange={() => setReason(r)}
                className="size-5"
              />
              {t(('lab.collection.reasons.' + r) as Parameters<typeof t>[0])}
            </label>
          ))}
          {reason === 'other' && (
            <input
              className={inputClass}
              value={note}
              maxLength={200}
              aria-label={t('lab.collection.reasonNote')}
              placeholder={t('lab.collection.reasonNote')}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="lg" loading={step.isPending} disabled={!reason} onClick={sendReason}>
              {t('lab.collection.reasonSend')}
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={step.isPending}
              onClick={() => setAsking(false)}
            >
              {t('lab.collection.reasonCancel')}
            </Button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className={message.ok ? 'text-sm text-success' : 'text-sm text-danger'}>
          {message.text}
        </p>
      )}
    </li>
  );
}

/** Accepted bookings waiting for a sample: who collects, and when the sample is in hand. */
export function LabCollectionScreen() {
  const t = useT();
  const { unitId, unit } = useLabUnit();
  const canCollect = Boolean(unit && canOpenArea('collection', unit));
  // A field collector sees only their own pickups and cannot hand them out.
  const canAssign = canCollect && !(unit && isFieldCollector(unit));
  const bookings = useLabBookings(unitId, canCollect);
  const collectors = useQuery({
    queryKey: labCollectorsKey(unitId ?? ''),
    queryFn: () => getLabCollectors(unitId!),
    enabled: Boolean(unitId) && canAssign,
  });
  // Soonest first: today's collections on top.
  const waiting = (bookings.data?.items ?? [])
    .filter((b) => b.status === 'accepted')
    .sort((a, b) => a.collection.date.localeCompare(b.collection.date));

  return (
    <>
      <PageHeader title={t('areas.collection.title')} description={t('lab.collection.intro')} />
      <Panel>
        {bookings.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        ) : bookings.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : waiting.length === 0 ? (
          <EmptyState icon={TestTube} title={t('lab.collection.none')} />
        ) : (
          <ul className="divide-y divide-line">
            {waiting.map((b) => (
              <CollectionRow
                key={b.id}
                b={b}
                unitId={unitId!}
                collectors={collectors.data?.items ?? []}
                canCollect={canCollect}
                canAssign={canAssign}
              />
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
