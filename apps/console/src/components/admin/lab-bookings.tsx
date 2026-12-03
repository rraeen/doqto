'use client';

import {
  LAB_BOOKING_STATUSES,
  type LabAdminRevealField,
  type LabBookingStatus,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip, type StatusTone } from '@doqto/ui/status-chip';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, FlaskConical } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  adminLabBookingsKey,
  labBookingsAdminClient,
  type LabBookingsAdminClient,
} from '@/lib/api/admin-lab-bookings';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';

const TONE: Record<LabBookingStatus, StatusTone> = {
  payment_pending: 'neutral',
  requested: 'warning',
  accepted: 'info',
  sample_collected: 'info',
  processing: 'info',
  report_ready: 'success',
  completed: 'success',
  rejected: 'danger',
  cancelled_by_patient: 'neutral',
  expired: 'danger',
  no_show: 'danger',
};

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** Lab bookings across the labs in the viewer's zones (LB-21). Names and phones stay masked here. */
export function LabBookingList({
  client = labBookingsAdminClient,
}: {
  client?: LabBookingsAdminClient;
}) {
  const t = useT();
  const [unitId, setUnitId] = useState('');
  const [status, setStatus] = useState<LabBookingStatus | ''>('');
  const [day, setDay] = useState('');
  const list = useInfiniteQuery({
    queryKey: [...adminLabBookingsKey, 'list', unitId, status, day],
    queryFn: ({ pageParam }) =>
      client.list({
        unitId: unitId || undefined,
        status: status || undefined,
        day: day || undefined,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Keeps the filters (and the lab choices) on screen while a new filter loads.
    placeholderData: keepPreviousData,
  });
  const labs = list.data?.pages[0]?.labs ?? [];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader
        title={t('areas.labBookings.title')}
        description={t('areas.labBookings.description')}
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t('labBookings.lab')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
            >
              <option value="">{t('labBookings.allLabs')}</option>
              {labs.map((lab) => (
                <option key={lab.unitId} value={lab.unitId}>
                  {lab.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('labBookings.statusLabel')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as LabBookingStatus | '')}
            >
              <option value="">{t('labBookings.allStatuses')}</option>
              {LAB_BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`labBookings.status.${s}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('labBookings.day')}>
          {({ id }) => (
            <Input id={id} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          )}
        </Field>
      </div>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : items.length === 0 ? (
        <EmptyState icon={FlaskConical} title={t('labBookings.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 p-4">
                <Link
                  href={`${basePath}/lab-bookings/${b.id}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {b.code}
                </Link>
                <span className="text-sm">{b.labName}</span>
                <span className="text-sm text-ink-muted">
                  {b.patientName} · {b.patientPhone}
                </span>
                <StatusChip tone={TONE[b.status]}>{t(`labBookings.status.${b.status}`)}</StatusChip>
                <span className="ml-auto text-xs text-ink-muted">
                  {b.date} · {t(`labBookings.window.${b.window}`)}
                </span>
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
          {t('labBookings.more')}
        </Button>
      )}
    </>
  );
}

/** One booking and its timeline. The name and phone are fetched only when asked, and logged. */
export function LabBookingDetail({
  id,
  client = labBookingsAdminClient,
}: {
  id: string;
  client?: LabBookingsAdminClient;
}) {
  const t = useT();
  const [reveal, setReveal] = useState<readonly LabAdminRevealField[]>([]);
  const q = useQuery({
    queryKey: [...adminLabBookingsKey, 'one', id, reveal],
    queryFn: () => client.get(id, reveal),
    placeholderData: keepPreviousData,
    // Every fetch with a reveal writes a log row, so nothing refetches by itself.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const back = (
    <Link
      href={`${basePath}/lab-bookings`}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('labBookings.back')}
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
  const b = q.data;
  const show = (field: LabAdminRevealField, label: string) =>
    b.revealable.includes(field) && (
      <Button
        disabled={q.isFetching}
        onClick={() => (reveal.includes(field) ? void q.refetch() : setReveal([...reveal, field]))}
      >
        {label}
      </Button>
    );

  return (
    <>
      {back}
      <PageHeader title={b.code} description={b.labName} />
      {q.isError && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      <Panel>
        <div className="space-y-3 p-4 text-sm">
          <StatusChip tone={TONE[b.status]}>{t(`labBookings.status.${b.status}`)}</StatusChip>
          <p>
            {b.date} · {t(`labBookings.window.${b.window}`)} · {t(`labBookings.mode.${b.mode}`)}
          </p>
          <p>
            {t('labBookings.tests', { count: b.testCount })} · {formatRupees(b.totalPaise)}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-muted">{t('labBookings.patient')}</span>
            <span>{b.patientName}</span>
            {show('name', t('labBookings.showName'))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-muted">{t('labBookings.phone')}</span>
            <span>{b.patientPhone}</span>
            {show('phone', t('labBookings.showPhone'))}
          </div>
          {b.revealable.length > 0 && (
            <p className="text-xs text-ink-muted">{t('labBookings.revealNote')}</p>
          )}
          {b.labPhone && (
            <p>
              <span className="text-ink-muted">{t('labBookings.labPhone')}</span>{' '}
              <a href={`tel:${b.labPhone}`} className="text-brand-700">
                {b.labPhone}
              </a>
            </p>
          )}
          {b.rejectReason && (
            <p>
              <span className="text-ink-muted">{t('labBookings.reason')}</span> {b.rejectReason}
            </p>
          )}
          {b.onlinePayment && (
            <p>
              <span className="text-ink-muted">{t('labBookings.onlinePayment')}</span>{' '}
              {b.onlinePayment.paidAt
                ? t('labBookings.onlinePaid', {
                    amount: formatRupees(b.onlinePayment.amountPaise),
                    when: when(b.onlinePayment.paidAt),
                  })
                : t('labBookings.onlineNotPaid')}
            </p>
          )}
          {b.onlinePayment?.refund && (
            <p>
              <span className="text-ink-muted">{t('labBookings.refund')}</span>{' '}
              {b.onlinePayment.refund.status === 'processed'
                ? t('labBookings.refundDone', {
                    amount: formatRupees(b.onlinePayment.refund.amountPaise),
                    when: when(
                      b.onlinePayment.refund.processedAt ?? b.onlinePayment.refund.requestedAt,
                    ),
                  })
                : t('labBookings.refundPending', {
                    amount: formatRupees(b.onlinePayment.refund.amountPaise),
                    when: when(b.onlinePayment.refund.requestedAt),
                  })}{' '}
              · {t(`labBookings.refundReason.${b.onlinePayment.refund.reason}`)}
            </p>
          )}
        </div>
      </Panel>
      <section className="mt-6">
        <h2 className="mb-2 text-lg font-semibold text-ink">{t('labBookings.timeline')}</h2>
        <ol className="divide-y divide-line rounded-sm border border-line bg-white">
          {b.history.map((h, i) => (
            <li key={`${h.status}-${h.at}-${i}`} className="px-4 py-3 text-sm">
              <p className="font-medium text-ink">{t(`labBookings.status.${h.status}`)}</p>
              <p className="text-ink-muted">{when(h.at)}</p>
              {h.date && (
                <p className="text-ink-muted">
                  {t('labBookings.was')} {h.date}
                  {h.window ? ` · ${t(`labBookings.window.${h.window}`)}` : ''}
                </p>
              )}
              {h.note && <p className="text-ink-muted">{h.note}</p>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
