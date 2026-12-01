'use client';

import { type PharmacyCashRow } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  getPharmacyCashClient,
  istToday,
  pharmacyCashKey,
  type PharmacyCashClient,
} from '@/lib/api/pharmacy-cash';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { useCashText, rupeesToPaise, type CashText } from './pharmacy-cash-text';

const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{2,63}$/;

/**
 * Doqto admin: cash on delivery per staff member per day (PH-101). Collected is what staff
 * recorded at the door, deposited is what an admin confirmed was handed in, outstanding is the
 * difference. A deposit must equal the outstanding cash, so the books cannot drift quietly.
 */
export function PharmacyCashScreen({
  client = getPharmacyCashClient(),
  today = istToday(),
}: {
  client?: PharmacyCashClient;
  today?: string;
}) {
  const t = useCashText();
  const [date, setDate] = useState(today);
  const q = useQuery({
    queryKey: [...pharmacyCashKey, date],
    queryFn: () => client.day(date),
  });
  const [open, setOpen] = useState<string>();
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  const [closeNote, setCloseNote] = useState('');
  const [closeError, setCloseError] = useState<string>();
  const qc = useQueryClient();
  const closeDay = useMutation({
    mutationFn: () => client.close(date, closeNote.trim() || undefined),
    onSuccess: async () => {
      setCloseError(undefined);
      setNote('saved');
      await qc.invalidateQueries({ queryKey: pharmacyCashKey });
    },
    onError: () => setCloseError(t('closeFailed')),
  });

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      <div className="mb-4 max-w-xs">
        <Field label={t('dateLabel')}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="date"
              value={date}
              max={today}
              onChange={(e) => {
                setDate(e.target.value || today);
                setOpen(undefined);
                setNote(null);
              }}
            />
          )}
        </Field>
      </div>
      {note && (
        <p
          role="status"
          className={note === 'saved' ? 'mb-3 text-sm text-success' : 'mb-3 text-sm text-danger'}
        >
          {note === 'saved' ? t('saved') : t('saveFailed')}
        </p>
      )}
      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('loading')}
        </p>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('loadFailed')}
        </p>
      ) : q.data.rows.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('empty')}</p>
      ) : (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs uppercase tracking-wide text-ink-muted">
                  <th className="py-2 pr-3">{t('colStaff')}</th>
                  <th className="py-2 pr-3 text-right">{t('colOrders')}</th>
                  <th className="py-2 pr-3 text-right">{t('colCollected')}</th>
                  <th className="py-2 pr-3 text-right">{t('colDeposited')}</th>
                  <th className="py-2 pr-3 text-right">{t('colOutstanding')}</th>
                  <th className="py-2">{t('colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.rows.map((r) => (
                  <Row
                    key={r.staffId}
                    row={r}
                    date={date}
                    t={t}
                    isOpen={open === r.staffId}
                    onOpen={() => {
                      setOpen(open === r.staffId ? undefined : r.staffId);
                      setNote(null);
                    }}
                    client={client}
                    onDone={(ok) => {
                      setNote(ok ? 'saved' : 'failed');
                      if (ok) {
                        setOpen(undefined);
                        void qc.invalidateQueries({ queryKey: pharmacyCashKey });
                      }
                    }}
                  />
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line font-semibold">
                  <td className="py-2 pr-3">{t('totals')}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{q.data.totals.orders}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatRupees(q.data.totals.collectedPaise)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatRupees(q.data.totals.depositedPaise)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatRupees(q.data.totals.outstandingPaise)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      )}
      {q.data && !q.data.closed && (
        <div className="mt-4 max-w-md space-y-2">
          {q.data.totals.outstandingPaise > 0 && (
            <Field label={t('closeNote')}>
              {({ id }) => (
                <Input id={id} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
              )}
            </Field>
          )}
          <Button className="min-h-11" disabled={closeDay.isPending} onClick={() => closeDay.mutate()}>
            {t('close')}
          </Button>
          {closeError && (
            <p role="alert" className="text-sm text-danger">
              {closeError}
            </p>
          )}
        </div>
      )}
      {q.data?.closed && <p className="mt-4 text-sm text-ink">{t('closed')}</p>}
    </>
  );
}

function Row({
  row,
  date,
  t,
  isOpen,
  onOpen,
  client,
  onDone,
}: {
  row: PharmacyCashRow;
  date: string;
  t: CashText;
  isOpen: boolean;
  onOpen: () => void;
  client: PharmacyCashClient;
  onDone: (ok: boolean) => void;
}) {
  return (
    <>
      <tr>
        <td className="py-2 pr-3">
          <span className="font-medium text-ink">{row.staffName}</span>
          {row.depositReference && (
            <span className="block text-xs text-ink-muted">
              {t('reference', { ref: row.depositReference })}
            </span>
          )}
          {row.outstandingOrders.length > 0 && (
            <span className="block text-xs text-ink-muted">
              {t('orderNumbers', { numbers: row.outstandingOrders.join(', ') })}
            </span>
          )}
        </td>
        <td className="py-2 pr-3 text-right tabular-nums">{row.orders}</td>
        <td className="py-2 pr-3 text-right tabular-nums">{formatRupees(row.collectedPaise)}</td>
        <td className="py-2 pr-3 text-right tabular-nums">{formatRupees(row.depositedPaise)}</td>
        <td className="py-2 pr-3 text-right tabular-nums">{formatRupees(row.outstandingPaise)}</td>
        <td className="py-2">
          {row.outstandingPaise > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 px-3"
              aria-expanded={isOpen}
              onClick={onOpen}
            >
              {t('depositFor')}
            </Button>
          )}
        </td>
      </tr>
      {isOpen && (
        <tr>
          <td colSpan={6} className="pb-3">
            <DepositForm row={row} date={date} t={t} client={client} onDone={onDone} />
          </td>
        </tr>
      )}
    </>
  );
}

function DepositForm({
  row,
  date,
  t,
  client,
  onDone,
}: {
  row: PharmacyCashRow;
  date: string;
  t: CashText;
  client: PharmacyCashClient;
  onDone: (ok: boolean) => void;
}) {
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reference?: string }>({});
  const save = useMutation({
    mutationFn: (body: { amountPaise: number; reference: string }) =>
      client.deposit({ staffId: row.staffId, date, ...body }),
    onSuccess: () => onDone(true),
    onError: () => onDone(false),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const paise = rupeesToPaise(amount);
    const next: typeof errors = {};
    if (paise === null) next.amount = t('errAmount');
    else if (paise !== row.outstandingPaise) {
      next.amount = t('errMatch', { amount: formatRupees(row.outstandingPaise) });
    }
    if (!REFERENCE.test(reference.trim())) next.reference = t('errReference');
    setErrors(next);
    if (next.amount || next.reference || paise === null) return;
    save.mutate({ amountPaise: paise, reference: reference.trim() });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={t('depositTitle', { name: row.staffName })}
      className="space-y-3 rounded-sm border border-line p-3"
    >
      <p className="text-sm text-ink">
        {t('depositBody', { date, amount: formatRupees(row.outstandingPaise) })}
      </p>
      <Field label={t('amountLabel')} error={errors.amount}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('referenceLabel')} error={errors.reference}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoComplete="off"
            maxLength={64}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        )}
      </Field>
      <Button
        type="submit"
        className="min-h-11 px-4"
        loading={save.isPending}
        disabled={save.isPending}
      >
        {save.isPending ? t('saving') : t('save')}
      </Button>
    </form>
  );
}
