'use client';

import {
  PHARMACY_REASON_MAX,
  type PharmacyOrderStatus,
  type PharmacyShopOrder,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { ConfirmSheet } from '@doqto/ui/confirm-sheet';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { isApiError } from '@doqto/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import type { PharmacyOrdersClient } from '@/lib/api/pharmacy-orders';
import { pharmacyOrdersKey } from '@/lib/api/pharmacy-orders';
import {
  ACTIONS_WITH_REASON,
  STATUS_TONE,
  availableActions,
  formatRupees,
  formatTimeLeft,
  msLeft,
  reasonProblem,
  urgency,
  type OrderRights,
  type ShopAction,
} from '@/lib/api/pharmacy-orders-logic';
import type { OrderText } from './order-text';
import type { OrderMessageKey } from './order-messages';

export const statusKey = (s: PharmacyOrderStatus): OrderMessageKey => `st_${s}`;

/** Runs a shop action on an order and refreshes every order list afterwards. */
export function useOrderAction(
  unitId: string,
  client: PharmacyOrdersClient,
  m: OrderText,
  onResult: (message: { ok: boolean; text: string }) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { orderId: string; action: ShopAction; reason?: string; code?: string }) =>
      client.act(unitId, v.orderId, v.action, v.reason, v.code),
    onSuccess: async (_order, v) => {
      onResult({ ok: true, text: m(`done_${v.action}` as OrderMessageKey) });
      await queryClient.invalidateQueries({ queryKey: pharmacyOrdersKey(unitId) });
    },
    onError: async (e) => {
      // A wrong pickup code says how many tries are left; too many locks the order.
      if (isApiError(e, 'OTP_INVALID')) {
        onResult({
          ok: false,
          text: m('wrongCode', { n: Number(e.details['attemptsLeft'] ?? 0) }),
        });
        await queryClient.invalidateQueries({ queryKey: pharmacyOrdersKey(unitId) });
        return;
      }
      if (isApiError(e, 'OTP_LOCKED')) {
        onResult({ ok: false, text: m('codeLocked') });
        await queryClient.invalidateQueries({ queryKey: pharmacyOrdersKey(unitId) });
        return;
      }
      // A conflict means someone else moved the order: show the latest state.
      const conflict = isApiError(e, 'CONFLICT');
      onResult({ ok: false, text: m(conflict ? 'conflict' : 'actionFailed') });
      if (conflict) await queryClient.invalidateQueries({ queryKey: pharmacyOrdersKey(unitId) });
    },
  });
}

/** Asks for the reason that a reject or a cancel needs, in a dialog. */
export function ReasonDialog({
  action,
  m,
  busy,
  onConfirm,
  onClose,
}: {
  action: 'reject' | 'cancel';
  m: OrderText;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  function confirm() {
    const problem = reasonProblem(reason);
    if (problem) {
      setError(m(problem === 'short' ? 'reasonShort' : 'reasonLong'));
      return;
    }
    setError(undefined);
    onConfirm(reason.trim());
  }
  return (
    <ConfirmSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={m(action === 'reject' ? 'rejectTitle' : 'cancelTitle')}
      description={m(action === 'reject' ? 'rejectHint' : 'cancelHint')}
      confirmLabel={m(action === 'reject' ? 'confirmReject' : 'confirmCancel')}
      cancelLabel={m('keep')}
      onConfirm={confirm}
      loading={busy}
      danger
    >
      <Field label={m('reasonLabel')} error={error}>
        {({ id, describedBy, invalid }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            maxLength={PHARMACY_REASON_MAX}
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmSheet>
  );
}

/** The pickup code the shop types in to hand an order over. Wrong codes are counted by the server. */
export function PickupCodeDialog({
  m,
  busy,
  attemptsLeft,
  locked,
  error,
  onConfirm,
  onClose,
}: {
  m: OrderText;
  busy: boolean;
  attemptsLeft: number | null | undefined;
  locked: boolean | undefined;
  /** The server's last answer, shown inside the dialog. */
  error?: string;
  onConfirm: (code: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string>();
  function confirm() {
    if (!/^\d{6}$/.test(code)) {
      setProblem(m('codeShort'));
      return;
    }
    setProblem(undefined);
    onConfirm(code);
  }
  return (
    <ConfirmSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={m('pickupCodeTitle')}
      description={locked ? m('pickupLocked') : m('pickupCodeHint')}
      confirmLabel={m('confirmPickedUp')}
      cancelLabel={m('keep')}
      onConfirm={confirm}
      loading={busy}
    >
      <Field label={m('pickupCodeLabel')} error={problem ?? error}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            autoFocus
            disabled={locked}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
        )}
      </Field>
      {typeof attemptsLeft === 'number' && !locked && (
        <p className="mt-2 text-sm text-ink-muted">{m('pickupAttempts', { n: attemptsLeft })}</p>
      )}
    </ConfirmSheet>
  );
}

/** What each action button looks like. */
export const ACTION_VARIANT: Record<ShopAction, 'primary' | 'outline' | 'danger'> = {
  accept: 'primary',
  pack: 'primary',
  dispatch: 'primary',
  ready: 'primary',
  pickedUp: 'primary',
  reject: 'danger',
  cancel: 'danger',
};

/** The buttons for an order: only the moves the status table and the person's role allow. */
export function OrderActions({
  status,
  rights,
  serverActions,
  fulfilment,
  m,
  busy,
  onAct,
}: {
  status: PharmacyOrderStatus;
  rights: OrderRights;
  serverActions?: readonly PharmacyOrderStatus[];
  fulfilment?: 'delivery' | 'pickup';
  m: OrderText;
  busy: boolean;
  onAct: (action: ShopAction) => void;
}) {
  const actions = availableActions(status, rights, serverActions, fulfilment);
  if (actions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a) => (
        <Button
          key={a}
          size="sm"
          variant={ACTION_VARIANT[a]}
          disabled={busy}
          onClick={() => onAct(a)}
        >
          {m(a)}
        </Button>
      ))}
    </div>
  );
}

const SLIP_STATUSES: readonly PharmacyOrderStatus[] = ['accepted', 'packed', 'dispatched'];

/** Time left to answer a new order, with a warning when it is short or over. */
export function TimeLeft({
  respondBy,
  now,
  m,
}: {
  respondBy: string | null;
  now: Date;
  m: OrderText;
}) {
  const ms = msLeft(respondBy, now);
  const level = urgency(ms);
  if (ms === null) return null;
  return (
    <span
      className={
        level === 'late'
          ? 'font-semibold text-danger'
          : level === 'urgent'
            ? 'font-semibold text-warning'
            : 'text-ink'
      }
    >
      {level === 'late' ? m('timeUp') : m('timeLeft', { time: formatTimeLeft(ms) })}
    </span>
  );
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

/**
 * One order: patient, address, lines, money, payment and history. Never the delivery OTP: the
 * shop's order has none. Polls with the list so the status stays current.
 */
export function OrderDetail({
  unitId,
  orderId,
  client,
  rights,
  now,
  m,
  onClose,
}: {
  unitId: string;
  orderId: string;
  client: PharmacyOrdersClient;
  rights: OrderRights;
  now: Date;
  m: OrderText;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: [...pharmacyOrdersKey(unitId), 'one', orderId],
    queryFn: () => client.get(unitId, orderId),
    refetchInterval: 15_000,
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [reasonFor, setReasonFor] = useState<'reject' | 'cancel'>();
  const [codeOpen, setCodeOpen] = useState(false);
  const run = useOrderAction(unitId, client, m, setMessage);

  if (q.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {m('loading')}
      </p>
    );
  }
  if (q.isError) {
    return (
      <div role="alert" className="text-sm text-danger">
        {m('error')}{' '}
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          {m('retry')}
        </Button>
      </div>
    );
  }
  const o: PharmacyShopOrder = q.data;

  function act(action: ShopAction) {
    setMessage(undefined);
    if (ACTIONS_WITH_REASON.includes(action)) setReasonFor(action as 'reject' | 'cancel');
    else if (action === 'pickedUp') setCodeOpen(true);
    else run.mutate({ orderId: o.id, action });
  }

  return (
    <Panel
      title={m('detailTitle', { number: o.number })}
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          {m('close')}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <StatusChip tone={STATUS_TONE[o.status]}>{m(statusKey(o.status))}</StatusChip>
          {o.fulfilment === 'pickup' && <StatusChip tone="info">{m('pickupBadge')}</StatusChip>}
          {o.status === 'placed' && <TimeLeft respondBy={o.respondBy} now={now} m={m} />}
        </div>
        {o.status === 'ready_for_pickup' && o.pickupBy && (
          <p className="text-ink-muted">{m('pickupDeadline', { time: when(o.pickupBy) })}</p>
        )}
        {o.status === 'placed' &&
          msLeft(o.respondBy, now) !== null &&
          msLeft(o.respondBy, now)! <= 0 && <p className="text-danger">{m('timeUpHint')}</p>}
        {message && (
          <p role="status" className={message.ok ? 'text-success' : 'text-danger'}>
            {message.text}
          </p>
        )}
        <OrderActions
          status={o.status}
          rights={rights}
          serverActions={o.actions}
          fulfilment={o.fulfilment}
          m={m}
          busy={run.isPending}
          onAct={act}
        />
        {o.status === 'packed' && o.fulfilment !== 'pickup' && rights.dispatch && (
          <p className="text-ink-muted">{m('handoverNote')}</p>
        )}
        {o.status === 'packed' && o.fulfilment === 'pickup' && rights.orders && (
          <p className="text-ink-muted">{m('readyNote')}</p>
        )}
        {SLIP_STATUSES.includes(o.status) && (
          <Link
            href={`/pharmacy/orders/${o.id}/slip`}
            className="inline-flex font-semibold text-brand-700 hover:underline"
          >
            {m('printSlip')}
          </Link>
        )}

        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">
              {m('patient')}
            </dt>
            <dd className="text-ink">{o.patientName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">
              {m('phone')}
            </dt>
            <dd>
              <a href={`tel:${o.patientPhone}`} className="text-brand-700 hover:underline">
                {o.patientPhone}
              </a>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">
              {m('address')}
            </dt>
            <dd className="text-ink">
              {o.address
                ? [
                    o.address.line1,
                    o.address.line2,
                    `${o.address.city}, ${o.address.state} ${o.address.pincode}`,
                  ]
                    .filter(Boolean)
                    .join(', ')
                : m('pickupOrder')}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">
              {m('note')}
            </dt>
            <dd className="whitespace-pre-wrap text-ink">{o.note ?? m('noNote')}</dd>
          </div>
        </dl>

        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">
            {m('items')}
          </h3>
          <table className="w-full text-left">
            <thead className="text-xs text-ink-muted">
              <tr>
                <th className="py-1 pr-2">{m('items')}</th>
                <th className="py-1 pr-2 text-right">{m('colQty')}</th>
                <th className="py-1 pr-2 text-right">{m('colPrice')}</th>
                <th className="py-1 text-right">{m('colLine')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.items.map((i) => (
                <tr key={i.productId}>
                  <td className="py-2 pr-2">
                    <span className="font-medium text-ink">{i.name}</span>
                    <span className="block text-xs text-ink-muted">
                      {[i.strength, i.packSize].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{i.qty}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">
                    {formatRupees(i.pricePaise)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatRupees(i.linePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="mt-2 space-y-1 text-right">
            <div className="flex justify-between">
              <dt className="text-ink-muted">{m('itemsTotal')}</dt>
              <dd className="tabular-nums">{formatRupees(o.bill.itemsPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">{m('delivery')}</dt>
              <dd className="tabular-nums">{formatRupees(o.bill.deliveryFeePaise)}</dd>
            </div>
            <div className="flex justify-between text-xs">
              <dt className="text-ink-muted">{m('gstIncluded')}</dt>
              <dd className="tabular-nums">{formatRupees(o.bill.gstIncludedPaise)}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>{m('total')}</dt>
              <dd className="tabular-nums">{formatRupees(o.bill.totalPaise)}</dd>
            </div>
          </dl>
        </div>

        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">
            {m('payment')}
          </h3>
          <p className="text-ink">
            {o.cod ? m('paymentCodShort') : m('paymentOnline')} ·{' '}
            {m(`pay_${o.payment.status}` as OrderMessageKey)}
            {o.payment.refundedPaise > 0 && ` (${formatRupees(o.payment.refundedPaise)})`}
          </p>
          {o.cod && <p className="mt-1 text-sm font-medium text-ink">{m('paymentCod')}</p>}
        </div>

        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">
            {m('history')}
          </h3>
          <ol className="space-y-1">
            {o.statusHistory.map((h, i) => (
              <li key={`${h.status}-${i}`} className="text-ink">
                <span className="font-medium">{m(statusKey(h.status))}</span>{' '}
                <span className="text-ink-muted">
                  · {when(h.at)} · {m(`actor_${h.actor}` as OrderMessageKey)}
                </span>
                {h.note && (
                  <span className="block text-xs text-ink-muted">
                    {m('reasonShown', { reason: h.note })}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
      {codeOpen && (
        <PickupCodeDialog
          m={m}
          busy={run.isPending}
          attemptsLeft={o.pickupAttemptsLeft}
          locked={o.pickupLocked}
          error={message && !message.ok ? message.text : undefined}
          onClose={() => setCodeOpen(false)}
          onConfirm={(code) =>
            run.mutate(
              { orderId: o.id, action: 'pickedUp', code },
              { onSuccess: () => setCodeOpen(false) },
            )
          }
        />
      )}
      {reasonFor && (
        <ReasonDialog
          action={reasonFor}
          m={m}
          busy={run.isPending}
          onClose={() => setReasonFor(undefined)}
          onConfirm={(reason) =>
            run.mutate(
              { orderId: o.id, action: reasonFor, reason },
              { onSettled: () => setReasonFor(undefined) },
            )
          }
        />
      )}
    </Panel>
  );
}
