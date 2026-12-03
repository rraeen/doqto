'use client';

import { isApiError } from '@doqto/api-client';
import type { AdminLabSettlement, LabSettlementStatus } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import {
  adminLabSettlementsKey,
  generateAllLabSettlements,
  getLabCommission,
  labPayoutCsv,
  listLabPayouts,
  listLabSettlements,
  payLabSettlement,
  setLabCommission,
} from '@/lib/lab-settlements-api';

const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

function useErrorText() {
  const t = useT();
  return (err: unknown): string => (isApiError(err) ? err.message : t('common.somethingWrong'));
}

function download(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Doqto finance (LB-37): what each lab is owed from online payments, its commission, the
 * statements, the payout file and recording each payout. The monthly partner fee is on its own page.
 */
export function LabSettlements() {
  const t = useT();
  return (
    <div>
      <PageHeader title={t('areas.labSettlements.title')} description={t('areas.labSettlements.description')} />
      <p className="mb-4 text-sm text-ink-muted">{t('labSettlements.rule')}</p>
      <Labs />
      <Generate />
      <Statements />
    </div>
  );
}

function Labs() {
  const t = useT();
  const [open, setOpen] = useState<string>();
  const list = useQuery({ queryKey: [...adminLabSettlementsKey, 'labs'], queryFn: listLabPayouts });
  return (
    <Panel className="mb-4" title={t('labSettlements.labsTitle')}>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('labSettlements.empty')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {list.data.items.map((row) => (
            <li key={row.unitId} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-ink">{row.name}</p>
                  <p className="text-ink-muted">
                    {row.city} · {t('labSettlements.commission', { percent: row.commissionPercent })}
                  </p>
                  <p className="tabular-nums text-ink">
                    {t('labSettlements.payableNow', { amount: formatRupees(row.payableNowPaise) })} ·{' '}
                    {t('labSettlements.awaiting', { amount: formatRupees(row.awaitingPaise) })}
                  </p>
                </div>
                <Button
                  type="button"
                  aria-expanded={open === row.unitId}
                  onClick={() => setOpen(open === row.unitId ? undefined : row.unitId)}
                >
                  {open === row.unitId ? t('labSettlements.close') : t('labSettlements.manage')}
                </Button>
              </div>
              {open === row.unitId && <Commission unitId={row.unitId} />}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Commission({ unitId }: { unitId: string }) {
  const t = useT();
  const errorText = useErrorText();
  const client = useQueryClient();
  const key = [...adminLabSettlementsKey, 'commission', unitId];
  const one = useQuery({ queryKey: key, queryFn: () => getLabCommission(unitId) });
  const [percent, setPercent] = useState('');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => setLabCommission(unitId, { percent: Number(percent), reason: reason.trim() }),
    onSuccess: (next) => {
      client.setQueryData(key, next);
      void client.invalidateQueries({ queryKey: [...adminLabSettlementsKey, 'labs'] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('labSettlements.percent')}>
          {({ id }) => (
            <Input
              id={id}
              type="number"
              min="0"
              max="100"
              step="0.01"
              required
              placeholder={one.data ? String(one.data.percent) : undefined}
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
            />
          )}
        </Field>
        <Field label={t('labSettlements.reason')}>
          {({ id }) => (
            <Input
              id={id}
              required
              minLength={5}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={save.isPending || percent === '' || reason.trim().length < 5}>
          {t('labSettlements.save')}
        </Button>
      </form>
      {save.isError && (
        <p role="alert" className="text-danger">
          {errorText(save.error)}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-success">
          {t('labSettlements.saved')}
        </p>
      )}
      {one.data && one.data.items.length > 0 && (
        <ul className="space-y-1 text-ink-muted">
          {one.data.items.map((c) => (
            <li key={c.at}>
              {t('labSettlements.history', {
                previous: c.previousPercent,
                percent: c.percent,
                at: c.at.slice(0, 10),
                who: c.changedByName ?? t('labSettlements.someone'),
                reason: c.reason,
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Generate() {
  const t = useT();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [periodTo, setPeriodTo] = useState(yesterday());
  const run = useMutation({
    mutationFn: () => generateAllLabSettlements(periodTo),
    onSuccess: () => void client.invalidateQueries({ queryKey: adminLabSettlementsKey }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    run.mutate();
  }

  return (
    <Panel className="mb-4" title={t('labSettlements.generateTitle')}>
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('labSettlements.periodTo')}>
          {({ id }) => (
            <Input id={id} type="date" required value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
          )}
        </Field>
        <Button type="submit" disabled={run.isPending || !periodTo}>
          {t('labSettlements.generateAll')}
        </Button>
      </form>
      {run.isError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorText(run.error)}
        </p>
      )}
      {run.data && (
        <p role="status" className="mt-2 text-sm text-ink">
          {t('labSettlements.generated', {
            created: run.data.created,
            exists: run.data.exists,
            carried: run.data.carriedForward,
            nothing: run.data.nothing,
          })}
        </p>
      )}
    </Panel>
  );
}

function Statements() {
  const t = useT();
  const errorText = useErrorText();
  const [status, setStatus] = useState<LabSettlementStatus | undefined>('pending');
  const list = useQuery({
    queryKey: [...adminLabSettlementsKey, 'list', status ?? 'all'],
    queryFn: () => listLabSettlements(status),
  });
  const csv = useMutation({
    mutationFn: () => labPayoutCsv('pending'),
    onSuccess: (text) => download(text, 'lab-payouts.csv'),
  });
  const filters: { value: LabSettlementStatus | undefined; label: string }[] = [
    { value: 'pending', label: t('labSettlements.filterPending') },
    { value: 'paid', label: t('labSettlements.filterPaid') },
    { value: undefined, label: t('labSettlements.filterAll') },
  ];

  return (
    <Panel title={t('labSettlements.statementsTitle')}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <Button
            key={f.label}
            type="button"
            variant={status === f.value ? 'primary' : 'secondary'}
            aria-pressed={status === f.value}
            onClick={() => setStatus(f.value)}
          >
            {f.label}
          </Button>
        ))}
        <Button type="button" variant="secondary" disabled={csv.isPending} onClick={() => csv.mutate()}>
          {t('labSettlements.download')}
        </Button>
      </div>
      {csv.isError && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {errorText(csv.error)}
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
        <p className="text-sm text-ink-muted">{t('labSettlements.noStatements')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line">
          {list.data.items.map((s) => (
            <StatementRow key={s.id} row={s} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function StatementRow({ row }: { row: AdminLabSettlement }) {
  const t = useT();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [reference, setReference] = useState('');
  const pay = useMutation({
    mutationFn: () => payLabSettlement(row.id, reference.trim()),
    onSuccess: () => void client.invalidateQueries({ queryKey: adminLabSettlementsKey }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    pay.mutate();
  }

  return (
    <li className="space-y-2 px-3 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink">{row.number}</span>
        <span className="text-ink">{row.labName}</span>
        <StatusChip tone={row.status === 'paid' ? 'success' : 'warning'}>
          {row.status === 'paid' ? t('labSettlements.statusPaid') : t('labSettlements.statusPending')}
        </StatusChip>
        {row.reference && (
          <span className="text-ink-muted">{t('labSettlements.reference', { reference: row.reference })}</span>
        )}
      </div>
      <p className="tabular-nums text-ink-muted">
        {t('labSettlements.period', { from: row.periodFrom, to: row.periodTo })} ·{' '}
        {t('labSettlements.bookings', { count: row.bookingCount })} ·{' '}
        {t('labSettlements.gross', { amount: formatRupees(row.grossPaise) })} ·{' '}
        {t('labSettlements.commissionAmount', { amount: formatRupees(row.commissionPaise) })} ·{' '}
        {t('labSettlements.refunds', { amount: formatRupees(row.refundsPaise) })} ·{' '}
        <strong className="text-ink">{t('labSettlements.net', { amount: formatRupees(row.netPaise) })}</strong>
      </p>
      {row.status === 'pending' && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
          <Field label={t('labSettlements.referenceFor', { number: row.number })}>
            {({ id }) => (
              <Input
                id={id}
                required
                minLength={3}
                maxLength={64}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" disabled={pay.isPending || reference.trim().length < 3}>
            {t('labSettlements.markPaid', { number: row.number })}
          </Button>
        </form>
      )}
      {pay.isError && (
        <p role="alert" className="text-danger">
          {errorText(pay.error)}
        </p>
      )}
    </li>
  );
}
