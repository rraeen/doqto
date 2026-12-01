'use client';

import {
  PHARMACY_ORDER_NOTE_MAX,
  PHARMACY_PROBLEM_KINDS,
  PHARMACY_PROBLEM_WINDOW_HOURS,
  PHARMACY_REASON_MAX,
  PHARMACY_REASON_MIN,
  canTransition,
  type PharmacyOrder,
} from '@doqto/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, FileDown, Phone, Store, Truck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { Field, Textarea } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import { pharmacyOrdersApi } from '@/lib/api/lazy';
import {
  pharmacyOrderKey,
  useCancelPharmacyOrder,
  usePharmacyPartialFillAnswer,
  useReportPharmacyProblem,
} from '@/lib/pharmacy-checkout';
import { useNow } from '@/lib/use-now';
import { formatIst } from './order-sections';
import { useMoney } from './pharmacy-shared';

/** Everything the patient should see first about an order in flight: who has it, the code, a question from the pharmacy. */
export function OrderLiveInfo({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      {(order.status === 'dispatched' || order.status === 'out_for_delivery') && (
        <p className="neu-card flex items-start gap-3 rounded-3xl p-4 text-sm text-ink">
          <Truck className="mt-0.5 size-5 shrink-0 text-brand-700" aria-hidden />
          <span>
            {t('pharmacy.order.doqtoDelivery')}
            {order.status === 'out_for_delivery' && order.deliveryPersonName
              ? ` ${t('pharmacy.order.deliveryPerson', { name: order.deliveryPersonName })}`
              : ''}
          </span>
        </p>
      )}
      {order.status === 'out_for_delivery' && order.deliveryOtp && (
        <DeliveryOtp code={order.deliveryOtp} />
      )}
      {order.status === 'ready_for_pickup' && <PickupPanel order={order} />}
      {order.partialFill?.status === 'awaiting_patient' && <PartialFillPanel order={order} />}
    </div>
  );
}

/** The code the patient shows at the shop. Only ever rendered while ready for pickup. */
function PickupPanel({ order }: { order: PharmacyOrder }) {
  const { t, locale } = useI18n();
  const code = order.pickupCode;
  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast(t('pharmacy.order.pickupCopied'));
    } catch {
      // Clipboard blocked: the code is on screen to show.
    }
  }
  return (
    <section
      aria-labelledby="pickup-title"
      className="neu-card space-y-3 rounded-3xl border border-brand-500/40 p-5"
    >
      <h2 id="pickup-title" className="flex items-center gap-2 text-lg font-semibold text-ink">
        <Store className="size-5 text-brand-700" aria-hidden />
        {t('pharmacy.order.pickupTitle')}
      </h2>
      <p className="text-sm text-ink">
        {t('pharmacy.order.pickupWhere', {
          shop: order.shop.name,
          address: order.shop.addressLine,
        })}
      </p>
      {code && (
        <>
          <p
            data-testid="pickup-code"
            aria-label={code.split('').join(' ')}
            className="text-center font-mono text-4xl font-bold tracking-[0.35em] text-ink"
          >
            {code}
          </p>
          <Button type="button" variant="outline" onClick={() => void copy()}>
            <Copy className="size-5" aria-hidden />
            {t('pharmacy.order.pickupCopy')}
          </Button>
        </>
      )}
      <p className="text-sm text-ink-muted">{t('pharmacy.order.pickupNote')}</p>
      {order.pickupBy && (
        <p className="text-sm font-medium text-ink">
          {t('pharmacy.order.pickupBy', { date: formatIst(order.pickupBy, locale) })}
        </p>
      )}
      <a
        href={`tel:${order.shop.phone}`}
        className="inline-flex min-h-tap items-center gap-2 text-sm font-medium text-brand-700"
      >
        <Phone className="size-4" aria-hidden />
        {t('pharmacy.order.callShop', { shop: order.shop.name })}
      </a>
    </section>
  );
}

/** The code the patient reads out to Doqto delivery. Only ever rendered while out for delivery. */
function DeliveryOtp({ code }: { code: string }) {
  const { t } = useI18n();
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      toast(t('pharmacy.order.otpCopied'));
    } catch {
      // Clipboard blocked: the code is on screen to read out.
    }
  }
  return (
    <section
      aria-labelledby="otp-title"
      className="neu-card space-y-3 rounded-3xl border border-brand-500/40 p-5"
    >
      <h2 id="otp-title" className="text-lg font-semibold text-ink">
        {t('pharmacy.order.otpTitle')}
      </h2>
      <p
        data-testid="delivery-otp"
        aria-label={code.split('').join(' ')}
        className="text-center font-mono text-4xl font-bold tracking-[0.35em] text-ink"
      >
        {code}
      </p>
      <p className="text-sm text-ink-muted">{t('pharmacy.order.otpNote')}</p>
      <Button type="button" variant="outline" onClick={() => void copy()}>
        <Copy className="size-5" aria-hidden />
        {t('pharmacy.order.otpCopy')}
      </Button>
    </section>
  );
}

/** "Some items are not available": the lines, the deadline, and Accept or Decline. */
function PartialFillPanel({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const answer = usePharmacyPartialFillAnswer();
  const now = useNow();
  const [declining, setDeclining] = useState(false);
  const [message, setMessage] = useState<string>();
  const fill = order.partialFill!;
  // `now` is 0 until the page has hydrated: no countdown then.
  const left =
    fill.respondBy && now ? Math.ceil((Date.parse(fill.respondBy) - now) / 60_000) : null;
  const late = left !== null && left <= 0;

  function send(accept: boolean) {
    setMessage(undefined);
    answer.mutate(
      { id: order.id, accept },
      {
        onSuccess: () => setDeclining(false),
        onError: (err) => {
          setDeclining(false);
          if (isApiError(err, 'CONFLICT')) {
            setMessage(t('pharmacy.order.partialGone'));
            void qc.invalidateQueries({ queryKey: pharmacyOrderKey(order.id) });
          } else setMessage(t('pharmacy.order.partialFailed'));
        },
      },
    );
  }

  return (
    <section
      aria-labelledby="partial-title"
      className="neu-card space-y-3 rounded-3xl border border-warning/40 p-5"
    >
      <h2 id="partial-title" className="text-lg font-semibold text-ink">
        {t('pharmacy.order.partialTitle')}
      </h2>
      <p className="text-sm text-ink-muted">{t('pharmacy.order.partialBody')}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink">
        {fill.lines.map((l) => (
          <li key={l.productId}>
            {t('pharmacy.order.partialLine', { name: l.name, qty: l.qty })} ({money(l.linePaise)})
          </li>
        ))}
      </ul>
      {fill.newTotalPaise !== null && (
        <p className="text-sm font-medium text-ink">
          {t('pharmacy.order.partialNewTotal', { amount: money(fill.newTotalPaise) })}
        </p>
      )}
      {fill.refundPaise > 0 && (
        <p className="text-sm text-success">
          {t('pharmacy.order.partialRefund', { amount: money(fill.refundPaise) })}
        </p>
      )}
      {left !== null && (
        <p className={late ? 'text-sm font-medium text-danger' : 'text-sm text-ink-muted'}>
          {late
            ? t('pharmacy.order.partialLate')
            : t('pharmacy.order.partialDeadline', { minutes: left })}
        </p>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={late || answer.isPending}
          loading={answer.isPending && answer.variables?.accept === true}
          onClick={() => send(true)}
        >
          {t('pharmacy.order.partialAccept')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={late || answer.isPending}
          onClick={() => setDeclining(true)}
        >
          {t('pharmacy.order.partialDecline')}
        </Button>
      </div>
      <p className="text-xs text-ink-muted">{t('pharmacy.order.partialDeclineNote')}</p>
      <ConfirmSheet
        open={declining}
        onOpenChange={setDeclining}
        title={t('pharmacy.order.partialDecline')}
        description={t('pharmacy.order.partialDeclineNote')}
        confirmLabel={t('pharmacy.order.partialDecline')}
        cancelLabel={t('pharmacy.order.cancelKeep')}
        danger
        loading={answer.isPending}
        onConfirm={() => send(false)}
      />
    </section>
  );
}

/** Cancel, offered only while the transition table lets the patient cancel from this status. */
export function CancelAction({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const cancel = useCancelPharmacyOrder();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  if (!order.canCancel || !canTransition(order.status, 'cancelled', 'patient')) return null;

  function confirm() {
    const trimmed = reason.trim();
    if (trimmed && trimmed.length < PHARMACY_REASON_MIN) {
      setError(t('pharmacy.order.problemErrNote'));
      return;
    }
    setError(undefined);
    cancel.mutate(
      { id: order.id, ...(trimmed ? { reason: trimmed } : {}) },
      {
        onSuccess: () => {
          setOpen(false);
          toast(t('pharmacy.order.cancelDone'));
        },
        onError: (err) => {
          if (isApiError(err, 'CONFLICT')) {
            // It moved on (packed, say): read it again and explain.
            setOpen(false);
            toast(t('pharmacy.order.cancelMoved'));
            void qc.invalidateQueries({ queryKey: pharmacyOrderKey(order.id) });
          } else setError(t('pharmacy.order.cancelFailed'));
        },
      },
    );
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {t('pharmacy.order.cancelBtn')}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={t('pharmacy.order.cancelTitle')}
        description={t('pharmacy.order.cancelBody')}
        confirmLabel={t('pharmacy.order.cancelConfirm')}
        cancelLabel={t('pharmacy.order.cancelKeep')}
        danger
        loading={cancel.isPending}
        onConfirm={confirm}
      >
        <Field label={t('pharmacy.order.cancelReason')} error={error}>
          {({ id, describedBy, invalid }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              maxLength={PHARMACY_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </ConfirmSheet>
    </>
  );
}

/** For a delivered order: report a problem inside the window, or show the report that is already open. */
export function ReportProblemAction({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const report = useReportPharmacyProblem();
  const [kind, setKind] = useState<(typeof PHARMACY_PROBLEM_KINDS)[number]>('wrong_item');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  const now = useNow();
  if (order.status !== 'delivered') return null;

  if (sent) {
    return (
      <p role="status" className="rounded-2xl bg-success-bg px-4 py-3 text-sm text-success">
        {t('pharmacy.order.problemSent')}
      </p>
    );
  }
  if (order.dispute?.status === 'open') {
    return <p className="text-sm text-ink-muted">{t('pharmacy.order.problemExists')}</p>;
  }
  const delivered = order.statusHistory.find((s) => s.status === 'delivered');
  const over =
    delivered &&
    now > 0 &&
    now - Date.parse(delivered.at) > PHARMACY_PROBLEM_WINDOW_HOURS * 3_600_000;
  if (over) {
    return (
      <p className="text-sm text-ink-muted">
        {t('pharmacy.order.problemWindowOver', { hours: PHARMACY_PROBLEM_WINDOW_HOURS })}
      </p>
    );
  }

  function submit() {
    const trimmed = note.trim();
    if (trimmed.length < PHARMACY_REASON_MIN) {
      setError(t('pharmacy.order.problemErrNote'));
      return;
    }
    setError(undefined);
    report.mutate(
      { id: order.id, body: { kind, note: trimmed } },
      {
        onSuccess: () => setSent(true),
        onError: (err) =>
          setError(
            isApiError(err, 'CONFLICT')
              ? t('pharmacy.order.problemExists')
              : t('pharmacy.order.problemFailed'),
          ),
      },
    );
  }

  return (
    <form
      noValidate
      aria-labelledby="problem-title"
      className="neu-card space-y-3 rounded-3xl p-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h2 id="problem-title" className="text-lg font-semibold text-ink">
        {t('pharmacy.order.problemTitle')}
      </h2>
      <p className="text-sm text-ink-muted">{t('pharmacy.order.problemIntro')}</p>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-ink">{t('pharmacy.order.problemWhat')}</legend>
        {PHARMACY_PROBLEM_KINDS.map((k) => (
          <label
            key={k}
            className="flex min-h-tap cursor-pointer items-center gap-3 text-sm text-ink"
          >
            <input
              type="radio"
              name="problem-kind"
              className="size-5 accent-brand-600"
              checked={kind === k}
              onChange={() => setKind(k)}
            />
            {t(`pharmacy.order.problemKind.${k}`)}
          </label>
        ))}
      </fieldset>
      <Field label={t('pharmacy.order.problemNoteLabel')} error={error}>
        {({ id, describedBy, invalid }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            maxLength={PHARMACY_ORDER_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" loading={report.isPending}>
        {t('pharmacy.order.problemSubmit')}
      </Button>
    </form>
  );
}

/** Download the tax invoice (a PDF) of a delivered order. */
export function InvoiceAction({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  if (order.status !== 'delivered') return null;

  async function download() {
    setBusy(true);
    setMessage(undefined);
    try {
      const { blob, fileName } = await pharmacyOrdersApi.fetchPharmacyInvoice(order.id);
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (err) {
      setMessage(
        isApiError(err, 'CONFLICT')
          ? t('pharmacy.order.invoiceNotReady')
          : t('pharmacy.order.invoiceFailed'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" loading={busy} onClick={() => void download()}>
        <FileDown className="size-5" aria-hidden />
        {t('pharmacy.order.invoiceBtn')}
      </Button>
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  );
}
