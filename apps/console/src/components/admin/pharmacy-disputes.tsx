'use client';

import {
  PHARMACY_DISPUTE_OUTCOMES,
  PHARMACY_DISPUTE_STATUSES,
  PHARMACY_REASON_MAX,
  PHARMACY_REASON_MIN,
  type PharmacyDisputeStatus,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { cn } from '@doqto/ui/cn';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MessageSquareWarning } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { authErrorKey } from '@/lib/admin-api';
import { basePath } from '@/lib/admin-config';
import {
  getPharmacyDisputesClient,
  pharmacyDisputesKey,
  type PharmacyDisputesClient,
} from '@/lib/api/pharmacy-disputes';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';

const DAY_MS = 24 * 60 * 60 * 1000;

type Tab = PharmacyDisputeStatus | 'all';
const TABS: Tab[] = ['open', ...PHARMACY_DISPUTE_STATUSES.filter((s) => s !== 'open'), 'all'];
type Outcome = (typeof PHARMACY_DISPUTE_OUTCOMES)[number];

/** Parses rupees ("125" or "125.50") to paise; `null` when it is not a positive amount. */
export function rupeesToPaise(v: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(v.trim())) return null;
  const paise = Math.round(Number(v) * 100);
  return paise > 0 ? paise : null;
}

/** The disputes support works (PH-64): open ones first, oldest first, by status. */
export function PharmacyDisputeQueue({
  client,
  now = new Date(),
}: {
  client?: PharmacyDisputesClient;
  /** Clock for the “older than 24 hours” mark. Tests pass a fixed time. */
  now?: Date;
}) {
  const t = useT();
  const api = client ?? getPharmacyDisputesClient();
  const waitingLong = (openedAt: string) => now.getTime() - Date.parse(openedAt) > DAY_MS;
  const [tab, setTab] = useState<Tab>('open');
  const list = useQuery({
    queryKey: [...pharmacyDisputesKey, 'list', tab],
    queryFn: () => api.list({ status: tab === 'all' ? undefined : tab }),
  });
  return (
    <>
      <PageHeader
        title={t('areas.pharmacyDisputes.title')}
        description={t('pharmacyDisputes.intro')}
      />
      <div
        role="tablist"
        aria-label={t('areas.pharmacyDisputes.title')}
        className="mb-3 flex flex-wrap gap-2"
      >
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm font-medium',
              tab === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink',
            )}
          >
            {t(`pharmacyDisputes.tab.${k}`)}
          </button>
        ))}
      </div>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={MessageSquareWarning} title={t('pharmacyDisputes.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {list.data.items.map((d) => (
              <li
                key={d.id}
                className={cn(
                  'flex flex-wrap items-center gap-3 p-4',
                  waitingLong(d.openedAt) && 'border-l-4 border-danger',
                )}
              >
                <Link
                  href={`${basePath}/pharmacy-disputes/${d.id}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {d.orderNumber}
                </Link>
                <span className="text-sm text-ink-muted">{d.shopName}</span>
                <span className="text-sm">{t(`pharmacyDisputes.kind.${d.kind}`)}</span>
                <StatusChip tone={d.status === 'open' ? 'warning' : 'neutral'}>
                  {t(`pharmacyDisputes.status.${d.status}`)}
                </StatusChip>
                {waitingLong(d.openedAt) && (
                  <span className="text-xs font-semibold text-danger">
                    {t('pharmacyDisputes.aged')}
                  </span>
                )}
                <span className="ml-auto text-xs text-ink-muted">
                  {new Date(d.openedAt).toLocaleDateString('en-IN')}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

/** One dispute: read it and close it with an outcome, a note and, for a refund, an amount. */
export function PharmacyDisputeDetail({
  id,
  client,
}: {
  id: string;
  client?: PharmacyDisputesClient;
}) {
  const t = useT();
  const api = client ?? getPharmacyDisputesClient();
  const queryClient = useQueryClient();
  const dispute = useQuery({
    queryKey: [...pharmacyDisputesKey, 'one', id],
    queryFn: () => api.get(id),
  });
  const orderId = dispute.data?.orderId;
  const left = useQuery({
    queryKey: [...pharmacyDisputesKey, 'refundable', orderId],
    queryFn: () => api.refundable(orderId!),
    enabled: Boolean(orderId),
  });
  const [outcome, setOutcome] = useState<Outcome>('resolved');
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string>();

  const resolve = useMutation({
    mutationFn: (body: Parameters<PharmacyDisputesClient['resolve']>[1]) => api.resolve(id, body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...pharmacyDisputesKey] });
    },
  });

  const back = (
    <Link
      href={`${basePath}/pharmacy-disputes`}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('pharmacyDisputes.back')}
    </Link>
  );
  if (dispute.isPending) {
    return (
      <>
        {back}
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (dispute.isError) {
    return (
      <>
        {back}
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      </>
    );
  }
  const d = dispute.data;
  const cap = left.data ?? 0;

  function submit() {
    setError(undefined);
    if (note.trim().length < PHARMACY_REASON_MIN) {
      setError(t('pharmacyDisputes.noteShort'));
      return;
    }
    let refundPaise: number | undefined;
    if (outcome === 'refunded') {
      const p = rupeesToPaise(amount);
      if (p === null) {
        setError(t('pharmacyDisputes.amountInvalid'));
        return;
      }
      if (p > cap) {
        setError(t('pharmacyDisputes.amountTooHigh', { max: formatRupees(cap) }));
        return;
      }
      refundPaise = p;
    }
    resolve.mutate({ outcome, note: note.trim(), ...(refundPaise ? { refundPaise } : {}) });
  }

  return (
    <>
      {back}
      <PageHeader
        eyebrow={t('areas.pharmacyDisputes.title')}
        title={d.orderNumber}
        actions={
          <StatusChip tone={d.status === 'open' ? 'warning' : 'neutral'}>
            {t(`pharmacyDisputes.status.${d.status}`)}
          </StatusChip>
        }
      />
      <Panel title={t('pharmacyDisputes.report')}>
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted">{t('pharmacyDisputes.shop')}</dt>
            <dd>{d.shopName}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('pharmacyDisputes.problem')}</dt>
            <dd>{t(`pharmacyDisputes.kind.${d.kind}`)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('pharmacyDisputes.opened')}</dt>
            <dd>{new Date(d.openedAt).toLocaleString('en-IN')}</dd>
          </div>
          {d.status !== 'open' && (
            <>
              <div>
                <dt className="text-ink-muted">{t('pharmacyDisputes.refunded')}</dt>
                <dd>{formatRupees(d.refundedPaise)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-ink-muted">{t('pharmacyDisputes.resolution')}</dt>
                <dd>{d.resolutionNote}</dd>
              </div>
            </>
          )}
        </dl>
      </Panel>

      {d.status === 'open' && !resolve.isSuccess && (
        <Panel className="mt-4" title={t('pharmacyDisputes.resolveTitle')}>
          <div
            className="space-y-3 p-4"
            role="group"
            aria-label={t('pharmacyDisputes.resolveTitle')}
          >
            <fieldset className="flex flex-wrap gap-4">
              <legend className="mb-1 text-sm font-medium">{t('pharmacyDisputes.outcome')}</legend>
              {PHARMACY_DISPUTE_OUTCOMES.map((o) => (
                <label key={o} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="outcome"
                    checked={outcome === o}
                    onChange={() => setOutcome(o)}
                  />
                  {t(`pharmacyDisputes.status.${o}`)}
                </label>
              ))}
            </fieldset>
            {outcome === 'refunded' && (
              <Field
                label={t('pharmacyDisputes.amount')}
                hint={t('pharmacyDisputes.amountHint', { max: formatRupees(cap) })}
              >
                {({ id: fid, describedBy }) => (
                  <Input
                    id={fid}
                    aria-describedby={describedBy}
                    inputMode="decimal"
                    className="max-w-40"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                )}
              </Field>
            )}
            <Field label={t('pharmacyDisputes.note')} hint={t('pharmacyDisputes.noteHint')}>
              {({ id: fid, describedBy }) => (
                <Textarea
                  id={fid}
                  aria-describedby={describedBy}
                  maxLength={PHARMACY_REASON_MAX}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {resolve.isError && (
              <p role="alert" className="text-sm text-danger">
                {t(authErrorKey(resolve.error))}
              </p>
            )}
            <Button loading={resolve.isPending} onClick={submit}>
              {t('pharmacyDisputes.confirm')}
            </Button>
          </div>
        </Panel>
      )}
      {resolve.isSuccess && (
        <p role="status" className="mt-4 text-sm text-success">
          {t('pharmacyDisputes.done')}
        </p>
      )}
    </>
  );
}
