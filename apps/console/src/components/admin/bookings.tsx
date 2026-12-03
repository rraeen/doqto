'use client';

import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  type LabAdminRevealField,
} from '@doqto/shared';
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
import { ArrowLeft, CalendarCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  adminBookingsKey,
  bookingsAdminClient,
  type BookingsAdminClient,
} from '@/lib/api/admin-bookings';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';

const TONE: Record<AppointmentStatus, StatusTone> = {
  pending_payment: 'neutral',
  pending_confirmation: 'warning',
  confirmed: 'info',
  checked_in: 'info',
  in_consult: 'info',
  completed: 'success',
  no_show: 'danger',
  cancelled_by_patient: 'neutral',
  cancelled_by_clinic: 'danger',
  expired: 'neutral',
};

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** Doctor bookings at clinics in the viewer's zones (AD-03). Names and phones stay masked here. */
export function BookingList({ client = bookingsAdminClient }: { client?: BookingsAdminClient }) {
  const t = useT();
  const [doctorId, setDoctorId] = useState('');
  const [status, setStatus] = useState<AppointmentStatus | ''>('');
  const [day, setDay] = useState('');
  const list = useInfiniteQuery({
    queryKey: [...adminBookingsKey, 'list', doctorId, status, day],
    queryFn: ({ pageParam }) =>
      client.list({
        doctorId: doctorId || undefined,
        status: status || undefined,
        day: day || undefined,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Keeps the filters (and the doctor choices) on screen while a new filter loads.
    placeholderData: keepPreviousData,
  });
  const doctors = list.data?.pages[0]?.doctors ?? [];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('areas.bookings.title')} description={t('areas.bookings.description')} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t('doctorBookings.doctor')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
            >
              <option value="">{t('doctorBookings.allDoctors')}</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('doctorBookings.statusLabel')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as AppointmentStatus | '')}
            >
              <option value="">{t('doctorBookings.allStatuses')}</option>
              {APPOINTMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`doctorBookings.status.${s}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('doctorBookings.day')}>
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
        <EmptyState icon={CalendarCheck} title={t('doctorBookings.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 p-4">
                <Link
                  href={`${basePath}/bookings/${b.id}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {b.doctorName || b.id}
                </Link>
                <span className="text-sm">{b.clinicName}</span>
                <span className="text-sm text-ink-muted">
                  {b.patientName} · {b.patientPhone}
                </span>
                <StatusChip tone={TONE[b.status]}>
                  {t(`doctorBookings.status.${b.status}`)}
                </StatusChip>
                <span className="ml-auto text-xs text-ink-muted">
                  {b.slotStart ? when(b.slotStart) : b.date}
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
          {t('doctorBookings.more')}
        </Button>
      )}
    </>
  );
}

/** One booking: history, payment state, and cancel with a full refund while it is still upcoming. */
export function BookingDetail({
  id,
  client = bookingsAdminClient,
}: {
  id: string;
  client?: BookingsAdminClient;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [reveal, setReveal] = useState<readonly LabAdminRevealField[]>([]);
  const [reason, setReason] = useState('');
  const key = [...adminBookingsKey, 'one', id, reveal];
  const q = useQuery({
    queryKey: key,
    queryFn: () => client.get(id, reveal),
    placeholderData: keepPreviousData,
    // Every fetch with a reveal writes a log row, so nothing refetches by itself.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const cancel = useMutation({
    mutationFn: () => client.cancel(id, { reason: reason.trim() }),
    onSuccess: (result) => {
      // The result comes back masked; fields already shown stay shown without a new reveal.
      const shown = q.data;
      queryClient.setQueryData(key, {
        ...result.booking,
        ...(shown && reveal.includes('name') ? { patientName: shown.patientName } : {}),
        ...(shown && reveal.includes('phone') ? { patientPhone: shown.patientPhone } : {}),
        revealable: result.booking.revealable.filter((f) => !reveal.includes(f)),
      });
      setReason('');
      void queryClient.invalidateQueries({ queryKey: [...adminBookingsKey, 'list'] });
    },
    // The attempt may have reached the server: show what it says now.
    onError: () => void q.refetch(),
  });
  const back = (
    <Link
      href={`${basePath}/bookings`}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('doctorBookings.back')}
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
  const result = cancel.data;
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
      <PageHeader title={b.doctorName} description={b.clinicName} />
      {q.isError && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      <Panel>
        <div className="space-y-3 p-4 text-sm">
          <StatusChip tone={TONE[b.status]}>{t(`doctorBookings.status.${b.status}`)}</StatusChip>
          <p>
            {b.slotStart ? when(b.slotStart) : b.date} · {t(`doctorBookings.source.${b.source}`)}
          </p>
          <p>
            <span className="text-ink-muted">{t('doctorBookings.made')}</span> {when(b.createdAt)}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-muted">{t('doctorBookings.patient')}</span>
            <span>{b.patientName}</span>
            {show('name', t('doctorBookings.showName'))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-muted">{t('doctorBookings.phone')}</span>
            <span>{b.patientPhone}</span>
            {show('phone', t('doctorBookings.showPhone'))}
          </div>
          {b.revealable.length > 0 && (
            <p className="text-xs text-ink-muted">{t('doctorBookings.revealNote')}</p>
          )}
        </div>
      </Panel>
      <Panel className="mt-4">
        <div className="space-y-2 p-4 text-sm">
          <h2 className="font-semibold text-ink">{t('doctorBookings.payment')}</h2>
          {b.payment ? (
            <>
              <p>
                {formatRupees(b.payment.amountPaise)} ·{' '}
                {b.payment.owed ? t('payments.owed') : t(`payments.status.${b.payment.status}`)}
              </p>
              {b.payment.refund && (
                <p>
                  <span className="text-ink-muted">{t('payments.refund')}</span>{' '}
                  {formatRupees(b.payment.refund.amountPaise)} · {when(b.payment.refund.at)}
                </p>
              )}
              {b.payment.id && (
                <Link
                  href={`${basePath}/payments/${b.payment.id}`}
                  className="font-medium text-brand-700 hover:underline"
                >
                  {t('doctorBookings.openPayment')}
                </Link>
              )}
            </>
          ) : (
            <p className="text-ink-muted">{t('doctorBookings.noPayment')}</p>
          )}
        </div>
      </Panel>
      {result && (
        <div role="status" className="mt-4 space-y-1 text-sm font-medium text-ink">
          <p>{t(`doctorBookings.outcome.${result.outcome}`)}</p>
          <p>{t(`doctorBookings.refundResult.${result.refund}`)}</p>
          <p>{t(result.patientTold ? 'doctorBookings.told' : 'doctorBookings.callPatient')}</p>
        </div>
      )}
      {cancel.isError && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      {b.cancellable && (
        <form
          className="mt-4 max-w-md space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!cancel.isPending) cancel.mutate();
          }}
        >
          <Field label={t('doctorBookings.reason')} hint={t('doctorBookings.reasonHint')}>
            {({ id: fieldId }) => (
              <Textarea
                id={fieldId}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" disabled={cancel.isPending || reason.trim().length < 3}>
            {t('doctorBookings.cancel')}
          </Button>
        </form>
      )}
      <section className="mt-6">
        <h2 className="mb-2 text-lg font-semibold text-ink">{t('doctorBookings.history')}</h2>
        <ol className="divide-y divide-line rounded-sm border border-line bg-white">
          {b.history.map((h, i) => (
            <li key={`${h.status}-${h.at}-${i}`} className="px-4 py-3 text-sm">
              <p className="font-medium text-ink">{t(`doctorBookings.status.${h.status}`)}</p>
              <p className="text-ink-muted">
                {when(h.at)} · {t(`doctorBookings.actor.${h.actor}`)}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
