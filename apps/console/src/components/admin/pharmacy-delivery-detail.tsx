'use client';

import {
  PHARMACY_DELIVERY_OTP_LENGTH,
  PHARMACY_RECEIVER_RELATIONS,
  type PharmacyAdminOrder,
  type PharmacyReceiverRelation,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  getPharmacyDeliveryClient,
  pharmacyDeliveryKey,
  type DeliveryHandover,
  type PharmacyDeliveryClient,
} from '@/lib/api/pharmacy-delivery';
import {
  cleanOtpInput,
  deliveryActions,
  deliveryError,
  isOtpLocked,
  otpProblem,
  timeSince,
  type DeliveryAction,
} from '@/lib/api/pharmacy-delivery-logic';
import { STATUS_TONE, formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { rupeesToPaise, useCashText } from '@/components/pharmacy/pharmacy-cash-text';
import { ReasonDialog, statusLabel, useNow, type DeliveryT } from './pharmacy-delivery-shared';

type Key = Parameters<DeliveryT>[0];
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

const POLL_MS = 15_000;
const BUTTON = 'min-h-11 px-4';

/**
 * One order for Doqto delivery staff: where to collect, where to deliver, whom to call, the items
 * to hand over, and the moves the staff may make. The delivery code is typed here and sent; it is
 * never shown, stored or put in a cache. Polled, so a change by someone else shows up.
 */
export function PharmacyDeliveryDetail({
  orderId,
  client = getPharmacyDeliveryClient(),
  nowOverride,
  pollMs = POLL_MS,
}: {
  orderId: string;
  client?: PharmacyDeliveryClient;
  nowOverride?: Date;
  pollMs?: number;
}) {
  const t = useT();
  const cash = useCashText();
  const now = useNow(nowOverride);
  const queryClient = useQueryClient();
  const [shown, setShown] = useState({ phone: false, address: false });
  const key = [...pharmacyDeliveryKey, 'one', orderId, shown];
  const q = useQuery({
    queryKey: key,
    queryFn: () => client.get(orderId, shown),
    refetchInterval: pollMs,
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [dialog, setDialog] = useState<'cancel' | 'unlock'>();
  const [busy, setBusy] = useState(false);

  const back = (
    <Link
      href={`${basePath}/pharmacy-orders`}
      className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('pharmacyDelivery.back')}
    </Link>
  );

  if (q.isPending) {
    return (
      <>
        {back}
        <p role="status" className="text-sm text-ink-muted">
          {t('pharmacyDelivery.loading')}
        </p>
      </>
    );
  }
  if (q.isError) {
    const kind = deliveryError(q.error).kind;
    return (
      <>
        {back}
        <p role="alert" className="text-sm text-danger">
          {t(
            kind === 'forbidden'
              ? 'pharmacyDelivery.forbidden'
              : kind === 'not_found'
                ? 'pharmacyDelivery.notFound'
                : 'pharmacyDelivery.generic',
          )}{' '}
          {kind !== 'forbidden' && kind !== 'not_found' && (
            <Button size="sm" variant="outline" className={BUTTON} onClick={() => void q.refetch()}>
              {t('pharmacyDelivery.retry')}
            </Button>
          )}
        </p>
      </>
    );
  }
  const o: PharmacyAdminOrder = q.data;
  const actions = deliveryActions(o);
  const locked = isOtpLocked(o);
  const unpaid = o.status === 'payment_pending';

  /** Runs a move; shows what happened; a conflict reloads the order. */
  async function run(done: Key, action: () => Promise<PharmacyAdminOrder>) {
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await action();
      queryClient.setQueryData(key, next);
      await queryClient.invalidateQueries({ queryKey: [...pharmacyDeliveryKey, 'list'] });
      setMessage({ ok: true, text: t(done) });
      setDialog(undefined);
    } catch (e) {
      const err = deliveryError(e);
      setDialog(undefined);
      if (err.kind === 'conflict') {
        await queryClient.invalidateQueries({ queryKey: key });
        setMessage({ ok: false, text: t('pharmacyDelivery.conflict') });
      } else if (err.kind === 'forbidden')
        setMessage({ ok: false, text: t('pharmacyDelivery.forbidden') });
      else setMessage({ ok: false, text: t('pharmacyDelivery.generic') });
    } finally {
      setBusy(false);
    }
  }

  const tone = STATUS_TONE[o.status];
  const dispatchedAt = o.statusHistory.findLast((h) => h.status === o.status)?.at ?? o.placedAt;

  return (
    <>
      {back}
      <PageHeader
        title={t('pharmacyDelivery.detailTitle', { number: o.number })}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <StatusChip tone={tone}>{statusLabel(t, o.status)}</StatusChip>
            {unpaid && <StatusChip tone="warning">{t('pharmacyDelivery.notPaid')}</StatusChip>}
          </span>
        }
      />
      {unpaid && <p className="mb-3 text-sm text-warning">{t('pharmacyDelivery.notPaidNote')}</p>}
      {message && (
        <p
          role="status"
          className={message.ok ? 'mb-3 text-sm text-success' : 'mb-3 text-sm text-danger'}
        >
          {message.text}
        </p>
      )}
      {o.status === 'dispatched' && (
        <p className="mb-3 text-sm text-ink-muted">
          {t('pharmacyDelivery.colWaiting')}: {timeSince(dispatchedAt, now).text}
        </p>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {actions.includes('start') && (
          <Button
            className={BUTTON}
            disabled={busy}
            onClick={() => void run('pharmacyDelivery.startDone', () => client.start(o.id))}
          >
            {t('pharmacyDelivery.start')}
          </Button>
        )}
        {actions.includes('cancel') && (
          <Button
            variant="danger"
            className={BUTTON}
            disabled={busy}
            onClick={() => setDialog('cancel')}
          >
            {t('pharmacyDelivery.cancel')}
          </Button>
        )}
        {actions.includes('unlock') && (
          <Button
            variant="outline"
            className={BUTTON}
            disabled={busy}
            onClick={() => setDialog('unlock')}
          >
            {t('pharmacyDelivery.unlock')}
          </Button>
        )}
      </div>

      {locked && (
        <div role="alert" className="mb-4 rounded-sm border border-danger p-3 text-sm text-danger">
          <p className="font-semibold">{t('pharmacyDelivery.otpLockedTitle')}</p>
          <p>{t('pharmacyDelivery.otpLockedBody')}</p>
        </div>
      )}
      {actions.includes('deliver') && o.cod && o.cod.cashStatus === 'pending' && (
        <div className="mb-3 rounded-sm border border-warning p-3" data-testid="collect-cash">
          <p className="text-base font-semibold text-ink">
            {cash('collectTitle', { amount: formatRupees(o.cod.amountDuePaise) })}
          </p>
          <p className="text-sm text-ink-muted">{cash('collectNote')}</p>
        </div>
      )}
      {actions.includes('deliver') && (
        <OtpEntry
          attemptsLeft={o.otpAttemptsLeft}
          busy={busy}
          cashDuePaise={o.cod && o.cod.cashStatus === 'pending' ? o.cod.amountDuePaise : undefined}
          onSubmit={async (code, cashPaise, handover) => {
            setBusy(true);
            setMessage(undefined);
            try {
              const next = await client.deliver(o.id, code, cashPaise, handover);
              queryClient.setQueryData(key, next);
              await queryClient.invalidateQueries({ queryKey: [...pharmacyDeliveryKey, 'list'] });
              setMessage({ ok: true, text: t('pharmacyDelivery.deliveredDone') });
              return null;
            } catch (e) {
              const err = deliveryError(e);
              if (err.kind === 'otp_invalid') {
                await queryClient.invalidateQueries({ queryKey: key });
                if (err.attemptsLeft === 0) {
                  // The order locks now and the code box goes away, so the notice lives up here.
                  setMessage({ ok: false, text: t('pharmacyDelivery.otpWrongLast') });
                  return null;
                }
                return t('pharmacyDelivery.otpWrong', { n: err.attemptsLeft });
              }
              await queryClient.invalidateQueries({ queryKey: key });
              if (err.kind === 'otp_locked') return t('pharmacyDelivery.otpLockedTitle');
              if (err.kind === 'conflict') return t('pharmacyDelivery.conflict');
              if (err.kind === 'forbidden') return t('pharmacyDelivery.forbidden');
              return t('pharmacyDelivery.generic');
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {o.status === 'delivered' && (o.deliveredAt || o.deliveredByName || o.deliveredTo) && (
        <div className="mb-4 rounded-sm border border-line p-3 text-sm" data-testid="handover">
          <p className="font-semibold text-ink">{t('pharmacyDelivery.handoverTitle')}</p>
          {o.deliveredAt && (
            <p className="text-ink">{t('pharmacyDelivery.deliveredAt', { time: when(o.deliveredAt) })}</p>
          )}
          {o.deliveredByName && (
            <p className="text-ink">{t('pharmacyDelivery.deliveredBy', { name: o.deliveredByName })}</p>
          )}
          {o.deliveredTo && (
            <p className="text-ink">
              {[
                o.deliveredTo.receivedBy,
                o.deliveredTo.relation &&
                  t(`pharmacyDelivery.relation_${o.deliveredTo.relation}` as Key),
                o.deliveredTo.note,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t('pharmacyDelivery.collectFrom')}>
          <p className="font-semibold text-ink">{o.shop.name}</p>
          <p className="text-sm text-ink">
            {[o.shop.addressLine, o.shop.city].filter(Boolean).join(', ')}
          </p>
          {o.shop.phone && (
            <a
              href={`tel:${o.shop.phone}`}
              aria-label={t('pharmacyDelivery.callLabel', { phone: o.shop.phone })}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline"
            >
              {o.shop.phone}
            </a>
          )}
        </Panel>
        <Panel title={t('pharmacyDelivery.deliverTo')}>
          <p className="font-semibold text-ink">{o.patientName}</p>
          <p className="text-sm text-ink">
            {o.address
              ? [
                  o.address.line1,
                  o.address.line2,
                  `${o.address.city}, ${o.address.state} ${o.address.pincode}`,
                ]
                  .filter(Boolean)
                  .join(', ')
              : t('pharmacyDelivery.pickupOrder')}
          </p>
          {o.address?.line1 === '***' && (
            <Button
              type="button"
              className={BUTTON}
              onClick={() => setShown((s) => ({ ...s, address: true }))}
            >
              {t('pharmacyDelivery.showAddress')}
            </Button>
          )}
          {o.patientPhone.includes('*') ? (
            <>
              <p className="text-sm text-ink">{o.patientPhone}</p>
              <Button
                type="button"
                className={BUTTON}
                onClick={() => setShown((s) => ({ ...s, phone: true }))}
              >
                {t('pharmacyDelivery.showPhone')}
              </Button>
            </>
          ) : (
            <a
              href={`tel:${o.patientPhone}`}
              aria-label={t('pharmacyDelivery.callLabel', { phone: o.patientPhone })}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline"
            >
              {o.patientPhone}
            </a>
          )}
          <p className="mt-1 text-xs text-ink-muted">
            {t('pharmacyDelivery.note')}: {o.note ?? t('pharmacyDelivery.noNote')}
          </p>
        </Panel>
      </div>

      <Panel className="mt-4" title={t('pharmacyDelivery.items')}>
        <ul className="divide-y divide-line text-sm">
          {o.items.map((i) => (
            <li key={i.productId} className="flex justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="font-medium text-ink">{i.name}</span>
                <span className="block text-xs text-ink-muted">
                  {[i.strength, i.packSize].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="shrink-0 tabular-nums text-ink">
                {t('pharmacyDelivery.qty')} {i.qty}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 flex justify-between text-sm font-semibold">
          <span>{t('pharmacyDelivery.total')}</span>
          <span className="tabular-nums">{formatRupees(o.bill.totalPaise)}</span>
        </p>
        <p className="mt-1 text-sm text-ink-muted">
          {t('pharmacyDelivery.payment')}:{' '}
          {o.cod ? cash('paymentCod') : t('pharmacyDelivery.paymentOnline')} ·{' '}
          {t(`pharmacyDelivery.pay_${o.payment.status}` as Key)}
        </p>
        {o.cod && o.cod.cashStatus !== 'pending' && (
          <p className="text-sm text-ink-muted">
            {cash('collectedLine', { amount: formatRupees(o.cod.cashCollectedPaise) })}
          </p>
        )}
      </Panel>

      <Panel className="mt-4" title={t('pharmacyDelivery.history')}>
        <ol className="space-y-1 text-sm">
          {o.statusHistory.map((h, i) => (
            <li key={`${h.status}-${i}`}>
              <span className="font-medium text-ink">{statusLabel(t, h.status)}</span>{' '}
              <span className="text-ink-muted">
                · {when(h.at)} · {t(`pharmacyDelivery.actor_${h.actor}` as Key)}
              </span>
              {h.note && (
                <span className="block text-xs text-ink-muted">
                  {t('pharmacyDelivery.reasonShown', { reason: h.note })}
                </span>
              )}
              {h.status === 'delivered' && o.deliveredTo && (
                <span className="block text-xs text-ink-muted">
                  {t('pharmacyDelivery.handoverTitle')}:{' '}
                  {[
                    o.deliveredTo.receivedBy,
                    o.deliveredTo.relation &&
                      t(`pharmacyDelivery.relation_${o.deliveredTo.relation}` as Key),
                    o.deliveredTo.note,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </li>
          ))}
        </ol>
      </Panel>

      {o.support && (
        <Panel className="mt-4" title={t('pharmacyDelivery.supportTitle')}>
          <p className="text-sm text-ink">
            {t('pharmacyDelivery.supportAttempts', { n: o.support.paymentAttempts })} ·{' '}
            {t('pharmacyDelivery.supportPaid', { amount: formatRupees(o.support.paidPaise) })}
          </p>
          <p className="text-sm text-ink-muted">
            {o.support.invoiceNumber
              ? t('pharmacyDelivery.supportInvoice', { number: o.support.invoiceNumber })
              : t('pharmacyDelivery.supportNoInvoice')}
          </p>
          <h3 className="mt-2 text-sm font-semibold">{t('pharmacyDelivery.supportRefunds')}</h3>
          {o.support.refunds.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('pharmacyDelivery.supportNoRefunds')}</p>
          ) : (
            <ul className="text-sm">
              {o.support.refunds.map((r, i) => (
                <li key={`${r.at}-${i}`}>
                  {t('pharmacyDelivery.supportRefund', {
                    amount: formatRupees(r.amountPaise),
                    status: r.status,
                    reason: r.reason,
                  })}
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-2 text-sm font-semibold">{t('pharmacyDelivery.supportLedger')}</h3>
          {o.support.ledger.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('pharmacyDelivery.supportNoLedger')}</p>
          ) : (
            <ul className="text-sm">
              {o.support.ledger.map((e, i) => (
                <li key={`${e.type}-${i}`}>
                  {t('pharmacyDelivery.supportLedgerRow', {
                    type: e.type,
                    amount: formatRupees(e.amountPaise),
                  })}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {dialog && (
        <ReasonDialog
          kind={dialog}
          busy={busy}
          onClose={() => setDialog(undefined)}
          onConfirm={(reason) =>
            void run(
              dialog === 'cancel'
                ? 'pharmacyDelivery.cancelledDone'
                : 'pharmacyDelivery.unlockedDone',
              () =>
                dialog === 'cancel' ? client.cancel(o.id, reason) : client.unlock(o.id, reason),
            )
          }
        />
      )}
    </>
  );
}

/**
 * The box for the patient's delivery code. It keeps the six digits only while they are typed, sends
 * them once, and empties itself after every try, right or wrong. It is a text box with a numeric
 * keyboard, with autocomplete off, so a browser does not remember the code.
 */
export function OtpEntry({
  attemptsLeft,
  busy,
  cashDuePaise,
  onSubmit,
}: {
  attemptsLeft: number | null;
  busy: boolean;
  /** Cash on delivery (PH-101): the amount to collect; the exact amount must be typed first. */
  cashDuePaise?: number;
  /** Resolves to a message to show (a wrong code), or `null`. */
  onSubmit: (
    code: string,
    cashPaise?: number,
    handover?: DeliveryHandover,
  ) => Promise<string | null>;
}) {
  const t = useT();
  const cash = useCashText();
  const [receivedBy, setReceivedBy] = useState('');
  const [relation, setRelation] = useState('');
  const [handNote, setHandNote] = useState('');
  const [handError, setHandError] = useState<string>();
  const [code, setCode] = useState('');
  const [cashText, setCashText] = useState('');
  const [cashError, setCashError] = useState<string>();
  const [error, setError] = useState<string>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    let cashPaise: number | undefined;
    if (cashDuePaise !== undefined) {
      // The staff member confirms the exact cash they took before the order can be delivered.
      cashPaise = rupeesToPaise(cashText) ?? undefined;
      if (cashPaise !== cashDuePaise) {
        setCashError(cash('collectExact', { amount: formatRupees(cashDuePaise) }));
        return;
      }
      setCashError(undefined);
    }
    const problem = otpProblem(code);
    if (problem) {
      setError(t(problem === 'empty' ? 'pharmacyDelivery.otpEmpty' : 'pharmacyDelivery.otpFormat'));
      return;
    }
    const hasPhone = (v: string) => /\d{7,}/.test(v.replace(/[\s-]/g, ''));
    if (hasPhone(receivedBy) || hasPhone(handNote)) {
      setHandError(t('pharmacyDelivery.handoverNoPhone'));
      return;
    }
    setHandError(undefined);
    const handover: DeliveryHandover = {
      ...(receivedBy.trim() ? { receivedBy: receivedBy.trim() } : {}),
      ...(relation ? { relation: relation as PharmacyReceiverRelation } : {}),
      ...(handNote.trim() ? { note: handNote.trim() } : {}),
    };
    const sent = code;
    setCode('');
    setError(undefined);
    const result = await onSubmit(
      sent,
      cashPaise,
      Object.keys(handover).length > 0 ? handover : undefined,
    );
    if (result) setError(result);
  }

  return (
    <form onSubmit={submit} className="mb-4 rounded-sm border border-line p-3" noValidate>
      {cashDuePaise !== undefined && (
        <Field
          label={cash('collectLabel')}
          hint={cash('collectHint', { amount: formatRupees(cashDuePaise) })}
          error={cashError}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="mb-3 min-h-12 text-lg"
              inputMode="decimal"
              autoComplete="off"
              value={cashText}
              onChange={(e) => setCashText(e.target.value)}
            />
          )}
        </Field>
      )}
      <Field label={t('pharmacyDelivery.receivedByLabel')} error={handError}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className="mb-3"
            maxLength={80}
            autoComplete="off"
            value={receivedBy}
            onChange={(e) => setReceivedBy(e.target.value)}
          />
        )}
      </Field>
      <label className="mb-3 block text-sm text-ink">
        {t('pharmacyDelivery.relationLabel')}
        <select
          className="mt-1 block min-h-11 w-full rounded-sm border border-line bg-surface px-2"
          value={relation}
          onChange={(e) => setRelation(e.target.value)}
        >
          <option value="">{t('pharmacyDelivery.relationNone')}</option>
          {PHARMACY_RECEIVER_RELATIONS.map((r) => (
            <option key={r} value={r}>
              {t(`pharmacyDelivery.relation_${r}` as Key)}
            </option>
          ))}
        </select>
      </label>
      <Field label={t('pharmacyDelivery.handoverNoteLabel')}>
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            className="mb-3"
            maxLength={140}
            autoComplete="off"
            value={handNote}
            onChange={(e) => setHandNote(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t('pharmacyDelivery.otpLabel')}
        hint={t('pharmacyDelivery.otpHint')}
        error={error}
      >
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className="min-h-12 text-lg tracking-[0.4em]"
            inputMode="numeric"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={PHARMACY_DELIVERY_OTP_LENGTH}
            value={code}
            onChange={(e) => setCode(cleanOtpInput(e.target.value))}
          />
        )}
      </Field>
      {attemptsLeft !== null && attemptsLeft < 5 && (
        <p className="mt-1 text-xs text-warning">
          {t('pharmacyDelivery.otpTriesLeft', { n: attemptsLeft })}
        </p>
      )}
      <Button type="submit" className="mt-3 min-h-11 px-4" loading={busy} disabled={busy}>
        {t('pharmacyDelivery.deliver')}
      </Button>
    </form>
  );
}

export type { DeliveryAction };
