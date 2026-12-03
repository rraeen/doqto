'use client';

import { isApiError } from '@doqto/api-client';
import type { AdminLabFeeDetail, LabFeeMonth } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { adminLabFeesKey, getLabFee, listLabFees, payLabFee, setLabFee } from '@/lib/lab-fees-api';

/**
 * The flat monthly partner fee of every lab (LB-33), overdue labs first. Nothing here suspends a
 * lab: that stays a decision a person takes on the lab's own page.
 */
export function LabFees() {
  const t = useT();
  const [open, setOpen] = useState<string>();
  const list = useQuery({ queryKey: adminLabFeesKey, queryFn: listLabFees });

  return (
    <div>
      <PageHeader title={t('areas.labFees.title')} description={t('areas.labFees.description')} />
      <p className="mb-4 text-sm text-ink-muted">{t('labFees.noAutoSuspend')}</p>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('labFees.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {list.data.items.map((row) => (
            <li key={row.unitId}>
              <Panel>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{row.name}</p>
                    <p className="text-sm text-ink-muted">
                      {row.city} ·{' '}
                      {row.fee
                        ? t('labFees.monthly', {
                            amount: formatRupees(row.fee.amountPaise),
                            month: row.fee.startMonth,
                          })
                        : t('labFees.notSet')}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {row.overdueMonths > 0 && (
                      <StatusChip tone="danger">
                        {t('labFees.overdue', {
                          months: row.overdueMonths,
                          amount: formatRupees(row.overduePaise),
                        })}
                      </StatusChip>
                    )}
                    <Button
                      type="button"
                      aria-expanded={open === row.unitId}
                      onClick={() => setOpen(open === row.unitId ? undefined : row.unitId)}
                    >
                      {open === row.unitId ? t('labFees.close') : t('labFees.open')}
                    </Button>
                  </div>
                </div>
                {open === row.unitId && <OneLab unitId={row.unitId} />}
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OneLab({ unitId }: { unitId: string }) {
  const t = useT();
  const one = useQuery({ queryKey: [...adminLabFeesKey, unitId], queryFn: () => getLabFee(unitId) });
  if (one.isPending) {
    return (
      <p role="status" className="mt-3 text-sm text-ink-muted">
        {t('common.loading')}
      </p>
    );
  }
  if (one.isError) {
    return (
      <p role="alert" className="mt-3 text-sm text-danger">
        {t('common.somethingWrong')}
      </p>
    );
  }
  return <LabDetail detail={one.data} />;
}

function useSaved(unitId: string) {
  const client = useQueryClient();
  return (next: AdminLabFeeDetail) => {
    client.setQueryData([...adminLabFeesKey, unitId], next);
    void client.invalidateQueries({ queryKey: adminLabFeesKey, exact: true });
  };
}

function useErrorText() {
  const t = useT();
  return (err: unknown): string => (isApiError(err) ? err.message : t('common.somethingWrong'));
}

function LabDetail({ detail }: { detail: AdminLabFeeDetail }) {
  const t = useT();
  const errorText = useErrorText();
  const saved = useSaved(detail.unitId);
  const [amount, setAmount] = useState(detail.fee ? String(detail.fee.amountPaise / 100) : '');
  const [start, setStart] = useState(detail.fee?.startMonth ?? detail.currentMonth);
  const amountPaise = Math.round(Number(amount) * 100);
  const save = useMutation({
    mutationFn: () => setLabFee(detail.unitId, { amountPaise, startMonth: start }),
    onSuccess: saved,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('labFees.amount')}>
          {({ id }) => (
            <Input
              id={id}
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          )}
        </Field>
        <Field label={t('labFees.startMonth')}>
          {({ id }) => (
            <Input id={id} type="month" required value={start} onChange={(e) => setStart(e.target.value)} />
          )}
        </Field>
        <Button type="submit" disabled={save.isPending || !(amountPaise > 0) || !start}>
          {t('labFees.save')}
        </Button>
      </form>
      <p className="text-sm text-ink-muted">{t('labFees.changeNote')}</p>
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(save.error)}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-sm text-success">
          {t('labFees.saved')}
        </p>
      )}
      {detail.months.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('labFees.noMonths')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line">
          {detail.months.map((m) => (
            <MonthRow key={m.month} unitId={detail.unitId} row={m} />
          ))}
        </ul>
      )}
    </div>
  );
}

function MonthRow({ unitId, row }: { unitId: string; row: LabFeeMonth }) {
  const t = useT();
  const errorText = useErrorText();
  const saved = useSaved(unitId);
  const [reference, setReference] = useState('');
  const pay = useMutation({
    mutationFn: () => payLabFee(unitId, row.month, reference.trim()),
    onSuccess: saved,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    pay.mutate();
  }

  return (
    <li className="flex flex-wrap items-end justify-between gap-3 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink">{row.month}</span>
        <span className="tabular-nums text-ink">{formatRupees(row.amountPaise)}</span>
        <StatusChip tone={row.status === 'paid' ? 'success' : row.overdue ? 'danger' : 'warning'}>
          {row.status === 'paid'
            ? t('labFees.statusPaid')
            : row.overdue
              ? t('labFees.statusOverdue')
              : t('labFees.statusDue')}
        </StatusChip>
        {row.reference && (
          <span className="text-ink-muted">{t('labFees.reference', { reference: row.reference })}</span>
        )}
      </div>
      {row.status === 'due' && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
          <Field label={t('labFees.referenceFor', { month: row.month })}>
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
            {t('labFees.markPaid', { month: row.month })}
          </Button>
        </form>
      )}
      {pay.isError && (
        <p role="alert" className="w-full text-danger">
          {errorText(pay.error)}
        </p>
      )}
    </li>
  );
}
