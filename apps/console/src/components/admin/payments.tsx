'use client';

import { PAYMENT_STATUSES, type AdminPaymentRow, type PaymentStatus } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input, Textarea, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip, type StatusTone } from '@doqto/ui/status-chip';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { ArrowLeft, IndianRupee } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  adminPaymentsKey,
  paymentsAdminClient,
  type PaymentsAdminClient,
} from '@/lib/api/admin-payments';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';

const TONE: Record<PaymentStatus, StatusTone> = {
  created: 'neutral',
  paid: 'success',
  failed: 'danger',
  refund_pending: 'warning',
  refunded: 'info',
};

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

function Chips({ payment }: { payment: AdminPaymentRow }) {
  const t = useT();
  return payment.owed ? (
    <StatusChip tone="danger">{t('payments.owed')}</StatusChip>
  ) : (
    <StatusChip tone={TONE[payment.status]}>{t(`payments.status.${payment.status}`)}</StatusChip>
  );
}

/** Booking-fee payments with totals; refunds that are still owed come first (AD-04). */
export function PaymentList({ client = paymentsAdminClient }: { client?: PaymentsAdminClient }) {
  const t = useT();
  const [status, setStatus] = useState<PaymentStatus | ''>('');
  const [day, setDay] = useState('');
  const list = useInfiniteQuery({
    queryKey: [...adminPaymentsKey, 'list', status, day],
    queryFn: ({ pageParam }) =>
      client.list({ status: status || undefined, day: day || undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const totals = list.data?.pages[0]?.totals;
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('areas.payments.title')} description={t('areas.payments.description')} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t('payments.statusLabel')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as PaymentStatus | '')}
            >
              <option value="">{t('payments.allStatuses')}</option>
              {PAYMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`payments.status.${s}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('payments.day')}>
          {({ id }) => (
            <Input id={id} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          )}
        </Field>
      </div>
      {totals && !list.isError && (
        <dl className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {(
            [
              ['collected', formatRupees(totals.collectedPaise), totals.count],
              ['refunded', formatRupees(totals.refundedPaise), null],
              ['atGateway', formatRupees(totals.refundAtGatewayPaise), null],
              ['owed', formatRupees(totals.owedPaise), totals.owedCount],
            ] as const
          ).map(([key, amount, count]) => (
            <div key={key} className="rounded-sm border border-line bg-white p-3">
              <dt className="text-xs text-ink-muted">{t(`payments.totals.${key}`)}</dt>
              <dd className="text-lg font-semibold text-ink">{amount}</dd>
              {count !== null && (
                <dd className="text-xs text-ink-muted">{t('payments.totals.count', { count })}</dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : items.length === 0 ? (
        <EmptyState icon={IndianRupee} title={t('payments.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-4">
                <Link
                  href={`${basePath}/payments/${p.id}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {p.doctorName || p.id}
                </Link>
                <span className="text-sm">{p.clinicName}</span>
                <span className="text-sm font-medium">{formatRupees(p.amountPaise)}</span>
                <Chips payment={p} />
                <span className="ml-auto text-xs text-ink-muted">{when(p.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('payments.more')}
        </Button>
      )}
    </>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="break-all">
      <span className="text-ink-muted">{label}</span> <span>{children}</span>
    </p>
  );
}

/** One payment, its gateway references and refund, and the retry for a refund that is owed. */
export function PaymentDetail({
  id,
  client = paymentsAdminClient,
}: {
  id: string;
  client?: PaymentsAdminClient;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const key = [...adminPaymentsKey, 'one', id];
  const q = useQuery({ queryKey: key, queryFn: () => client.get(id) });
  const retry = useMutation({
    mutationFn: () => client.retry(id, { reason: reason.trim() }),
    onSuccess: (result) => {
      queryClient.setQueryData(key, result.payment);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: [...adminPaymentsKey, 'list'] });
    },
    // The attempt may have reached the server: show what it says now.
    onError: () => void q.refetch(),
  });
  const back = (
    <Link
      href={`${basePath}/payments`}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('payments.back')}
    </Link>
  );
  if (!q.data) {
    return (
      <>
        {back}
        {q.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : (
          <p role="status" className="text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        )}
      </>
    );
  }
  const p = q.data;
  const outcome = retry.data?.outcome;

  return (
    <>
      {back}
      <PageHeader title={formatRupees(p.amountPaise)} description={p.doctorName} />
      <Panel>
        <div className="space-y-3 p-4 text-sm">
          <Chips payment={p} />
          <Line label={t('payments.made')}>{when(p.createdAt)}</Line>
          <Line label={t('payments.clinic')}>{p.clinicName}</Line>
          <Line label={t('payments.visit')}>{p.appointmentDate ?? '-'}</Line>
          <Line label={t('payments.booking')}>{p.appointmentId}</Line>
          <Line label={t('payments.gateway')}>{p.gateway}</Line>
          <Line label={t('payments.orderRef')}>{p.gatewayOrderId}</Line>
          <Line label={t('payments.paymentRef')}>{p.gatewayPaymentId ?? '-'}</Line>
          {p.refundOwedReason && (
            <Line label={t('payments.owedBecause')}>{p.refundOwedReason}</Line>
          )}
        </div>
      </Panel>
      {p.refund && (
        <Panel className="mt-4">
          <div className="space-y-2 p-4 text-sm">
            <h2 className="font-semibold text-ink">{t('payments.refund')}</h2>
            <Line label={t('payments.amount')}>{formatRupees(p.refund.amountPaise)}</Line>
            <Line label={t('payments.refundRef')}>{p.refund.id}</Line>
            <Line label={t('payments.refundReason')}>{p.refund.reason}</Line>
            <Line label={t('payments.refundAt')}>{when(p.refund.at)}</Line>
          </div>
        </Panel>
      )}
      {outcome && (
        <p role="status" className="mt-4 text-sm font-medium text-ink">
          {t(`payments.outcome.${outcome}`)}
        </p>
      )}
      {retry.isError && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      {p.retryInProgress && <p className="mt-4 text-sm text-ink-muted">{t('payments.sending')}</p>}
      {p.retryable && (
        <form
          className="mt-4 max-w-md space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!retry.isPending) retry.mutate();
          }}
        >
          <Field label={t('payments.reason')} hint={t('payments.reasonHint')}>
            {({ id: fieldId }) => (
              <Textarea
                id={fieldId}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" disabled={retry.isPending || reason.trim().length < 3}>
            {t('payments.retry')}
          </Button>
        </form>
      )}
    </>
  );
}
