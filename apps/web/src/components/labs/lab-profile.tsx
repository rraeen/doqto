'use client';

import { isApiError } from '@/lib/api/errors';
import type { LabTest } from '@doqto/shared';
import { ArrowLeft, Home, LogIn, MapPin, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Textarea, inputClass } from '@/components/ui/input';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import {
  LAB_BOOK_AHEAD_DAYS,
  openLabWindows,
  plusDays,
  todayIst,
  type LabDayChoice,
} from '@/lib/lab-windows';
import { useCreateLabBooking, useLab, usePayLabBooking } from '@/lib/labs';
import { formatRupees } from '@/lib/money';
import { useMe } from '@/lib/session';

/**
 * One lab: its tests by category, a cart, and the request form. The patient pays at the lab, or
 * online first when the lab offers it (LB-35): the request reaches the lab once it is paid.
 */
export function LabProfile({ slug }: { slug: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const me = useMe();
  const lab = useLab(slug);
  const book = useCreateLabBooking(slug);
  const pay = usePayLabBooking();
  const [payMethod, setPayMethod] = useState<'at_lab' | 'online'>('at_lab');
  const params = useSearchParams();
  const preset = params.get('tests');
  const applied = useRef(false);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (applied.current || !lab.data || !preset) return;
    const known = new Set(lab.data.catalogue.tests.map((test) => test.id));
    const ids = preset.split(',').filter((id) => known.has(id));
    if (ids.length) setPicked(ids);
    applied.current = true;
  }, [lab.data, preset]);
  const [filter, setFilter] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'lab' | 'home'>('lab');
  const [date, setDate] = useState(() => plusDays(todayIst(), 1));
  const [window, setWindow] = useState<LabDayChoice>('morning');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<{
    tests?: string;
    name?: string;
    address?: string;
    form?: string;
  }>({});
  const money = (p: number) => formatRupees(p, locale === 'hi' ? 'hi-IN' : 'en-IN');

  const tests = useMemo(() => lab.data?.catalogue.tests ?? [], [lab.data]);
  const chosen = useMemo(() => tests.filter((x) => picked.includes(x.id)), [tests, picked]);
  const total = chosen.reduce((sum, x) => sum + x.pricePaise, 0);
  const homeOk =
    Boolean(lab.data?.homeCollection) && chosen.length > 0 && chosen.every((x) => x.homeCollection);
  // What is shown is what is sent: home needs every test to allow it, and the time of day must be
  // one the lab is open for on that day.
  const visit: 'lab' | 'home' = mode === 'home' && homeOk ? 'home' : 'lab';
  const openWindows = openLabWindows(lab.data?.hours ?? [], date);
  const slot = openWindows.includes(window) ? window : (openWindows[0] ?? window);
  // Group by category, the lab's own order inside each.
  const needle = filter.trim().toLowerCase();
  const groups = useMemo(() => {
    const map = new Map<string, LabTest[]>();
    const visible = needle
      ? tests.filter((x) => `${x.name} ${x.categoryName ?? ''}`.toLowerCase().includes(needle))
      : tests;
    for (const x of visible)
      map.set(x.categoryName ?? '', [...(map.get(x.categoryName ?? '') ?? []), x]);
    return [...map.entries()].sort(([a], [b]) =>
      a === '' ? 1 : b === '' ? -1 : a.localeCompare(b),
    );
  }, [tests, needle]);

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  function submit() {
    const next: typeof errors = {};
    if (chosen.length === 0) next.tests = t('labs.errTests');
    if (name.trim().length < 2) next.name = t('labs.errName');
    if (visit === 'home' && address.trim().length < 5) next.address = t('labs.errAddress');
    if (!consent) next.form = t('labs.errConsent');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const online = payMethod === 'online' && lab.data?.onlinePayment === true && total > 0;
    book.mutate(
      {
        testIds: chosen.map((x) => x.id),
        patientName: name.trim(),
        mode: visit,
        date,
        window: slot,
        ...(visit === 'home' ? { address: address.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        recordsConsent: true,
        ...(online ? { paymentMethod: 'online' as const } : {}),
      },
      {
        onSuccess: async (b) => {
          if (b.status !== 'payment_pending') {
            toast.success(t('labs.sent'));
            router.push(`/lab-bookings/${b.id}`);
            return;
          }
          // Pay at once; if it does not finish, the booking page offers the payment again.
          try {
            const result = await pay.mutateAsync({ booking: b, patientPhone: me.data?.phone });
            if (result.kind === 'paid') toast.success(t('labs.sentPaid'));
            else toast.error(t(result.kind === 'unavailable' ? 'labs.payUnavailable' : 'labs.payNotDone'));
          } catch {
            toast.error(t('labs.payNotDone'));
          }
          router.push(`/lab-bookings/${b.id}`);
        },
        onError: (err) =>
          setErrors({ form: isApiError(err, 'CONFLICT') ? t('labs.tooMany') : t('labs.failed') }),
      },
    );
  }

  if (lab.isPending) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-24 w-full rounded-3xl" />
        <Skeleton className="h-64 w-full rounded-3xl" />
      </div>
    );
  }
  // A lab that cannot be loaded is not "no labs": say so and offer a retry. Only a 404 is "not found".
  if (lab.isError && !(isApiError(lab.error) && lab.error.status === 404)) {
    return <LoadError error={lab.error} onRetry={() => void lab.refetch()} />;
  }
  if (lab.isError || !lab.data) {
    return (
      <EmptyState
        icon={ArrowLeft}
        title={t('labs.none')}
        action={
          <Link href="/labs" className={buttonVariants({ size: 'lg', className: 'w-auto px-10' })}>
            {t('labs.back')}
          </Link>
        }
      />
    );
  }
  const data = lab.data;

  return (
    <div className="space-y-6">
      <Link
        href="/labs"
        className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t('labs.back')}
      </Link>

      <header className="neu-card space-y-2 rounded-3xl p-5">
        <h1 className="text-2xl font-bold text-ink">{data.name}</h1>
        <p className="flex items-start gap-1 text-sm text-ink-muted">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.address}, {data.city}
        </p>
        <div className="flex flex-wrap gap-2">
          {data.nablAccredited && (
            <Badge tone="success">
              <ShieldCheck className="size-3.5" aria-hidden /> {t('labs.nabl')}
            </Badge>
          )}
          {data.homeCollection && (
            <Badge tone="brand">
              <Home className="size-3.5" aria-hidden /> {t('labs.home')}
            </Badge>
          )}
        </div>
        {data.phone && <p className="text-sm text-ink">{data.phone}</p>}
        {data.about && <p className="text-sm text-ink-muted">{data.about}</p>}
        {data.hours.length > 0 && (
          <p className="text-sm text-ink-muted">
            {t('labs.hoursLabel')}:{' '}
            {data.hours.map((h) => `${h.start}–${h.end}`).filter((v, i, a) => a.indexOf(v) === i).join(', ')}
          </p>
        )}
      </header>

      <section aria-labelledby="tests-title" className="space-y-3">
        <h2 id="tests-title" className="text-lg font-bold text-ink">
          {t('labs.catalogueTitle')}
        </h2>
        {tests.length > 6 && (
          <Input
            type="search"
            aria-label={t('labs.filterTests')}
            placeholder={t('labs.filterTests')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        {groups.length === 0 ? (
          <p className="text-sm text-ink-muted">
            {tests.length === 0 ? t('labs.noTests') : t('labs.noMatch')}
          </p>
        ) : (
          groups.map(([category, list]) => (
            <div key={category || 'other'} className="neu-card rounded-3xl p-4">
              {category && <p className="mb-1 text-sm font-bold text-brand-700">{category}</p>}
              <ul className="divide-y divide-line">
                {list.map((x) => (
                  <li key={x.id} className="flex items-start justify-between gap-3 py-2">
                    <Checkbox
                      className="flex-1"
                      checked={picked.includes(x.id)}
                      onChange={() => toggle(x.id)}
                      label={
                        <span className="block">
                          <span className="font-semibold">{x.name}</span>
                          {x.homeCollection && (
                            <span className="ml-2 text-xs text-brand-700">
                              {t('labs.homeOnlyTag')}
                            </span>
                          )}
                          {x.sampleType && (
                            <span className="block text-xs text-ink-muted">
                              {t('labs.sample', { text: x.sampleType })}
                            </span>
                          )}
                          {x.preparation && (
                            <span className="block text-xs text-ink-muted">
                              {t('labs.prep', { text: x.preparation })}
                            </span>
                          )}
                        </span>
                      }
                    />
                    <span className="shrink-0 text-sm font-bold text-ink">
                      {money(x.pricePaise)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
        {errors.tests && (
          <p role="alert" className="text-sm text-danger">
            {errors.tests}
          </p>
        )}
      </section>

      {tests.length > 0 && (
        <section aria-labelledby="request-title" className="neu-card space-y-4 rounded-3xl p-5">
          <h2 id="request-title" className="text-lg font-bold text-ink">
            {t('labs.formTitle')}
          </h2>
          <p className="text-sm text-ink-muted">
            {t('labs.selected', { count: chosen.length })} ·{' '}
            <strong>{t('labs.total', { amount: money(total) })}</strong>
          </p>
          {!data.onlinePayment && <p className="text-xs text-ink-muted">{t('labs.payAtLab')}</p>}

          {!data.acceptingRequests ? (
            <p role="status" className="text-sm text-ink">{t('labs.notTaking')}</p>
          ) : me.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : !me.data ? (
            <Link
              href={`/login?next=${encodeURIComponent(`/labs/${slug}`)}`}
              className={buttonVariants({ size: 'lg', className: 'w-full' })}
            >
              <LogIn className="size-5" aria-hidden /> {t('labs.signIn')}
            </Link>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              noValidate
            >
              <Field label={t('labs.name')} error={errors.name}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    value={name}
                    maxLength={120}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
              </Field>
              <fieldset className="space-y-1">
                <legend className="mb-1 text-sm font-medium text-ink">{t('labs.mode')}</legend>
                <label className="flex min-h-tap items-center gap-3 text-sm">
                  <input
                    type="radio"
                    name="mode"
                    checked={visit === 'lab'}
                    onChange={() => setMode('lab')}
                    className="size-5 accent-brand-600"
                  />
                  {t('labs.modeLab')}
                </label>
                <label className="flex min-h-tap items-center gap-3 text-sm">
                  <input
                    type="radio"
                    name="mode"
                    checked={visit === 'home'}
                    disabled={!homeOk}
                    onChange={() => setMode('home')}
                    className="size-5 accent-brand-600"
                  />
                  {t('labs.modeHome')}
                </label>
                {!homeOk && chosen.length > 0 && (
                  <p className="text-xs text-ink-muted">{t('labs.homeUnavailable')}</p>
                )}
              </fieldset>
              {visit === 'home' && (
                <Field
                  label={t('labs.address2')}
                  hint={
                    data.homePins.length > 0
                      ? t('labs.pinsHint', { pins: data.homePins.join(', ') })
                      : t('labs.addressHint')
                  }
                  error={errors.address}
                >
                  {({ id, describedBy, invalid }) => (
                    <Textarea
                      id={id}
                      maxLength={400}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                    />
                  )}
                </Field>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('labs.date')}>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="date"
                      min={todayIst()}
                      max={plusDays(todayIst(), LAB_BOOK_AHEAD_DAYS)}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  )}
                </Field>
                <Field label={t('labs.window')}>
                  {({ id }) => (
                    <select
                      id={id}
                      className={inputClass}
                      value={slot}
                      onChange={(e) => setWindow(e.target.value as typeof window)}
                    >
                      {openWindows.map((w) => (
                        <option key={w} value={w}>
                          {t(`labs.window_${w}` as const)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              {data.closedDates.includes(date) && (
                <p role="alert" className="text-sm text-danger">{t('labs.closedDay')}</p>
              )}
              {!data.closedDates.includes(date) &&
                openWindows.length === 0 && (
                  <p role="alert" className="text-sm text-danger">{t('labs.windowClosed')}</p>
                )}
              <Field label={t('labs.note')}>
                {({ id }) => (
                  <Textarea
                    id={id}
                    maxLength={400}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                )}
              </Field>
              {data.onlinePayment && (
                <fieldset className="space-y-1">
                  <legend className="mb-1 text-sm font-medium text-ink">{t('labs.payHow')}</legend>
                  <label className="flex min-h-tap items-center gap-3 text-sm">
                    <input
                      type="radio"
                      name="payment"
                      checked={payMethod === 'at_lab'}
                      onChange={() => setPayMethod('at_lab')}
                      className="size-5 accent-brand-600"
                    />
                    {t('labs.payAtLabOption')}
                  </label>
                  <label className="flex min-h-tap items-center gap-3 text-sm">
                    <input
                      type="radio"
                      name="payment"
                      checked={payMethod === 'online'}
                      onChange={() => setPayMethod('online')}
                      className="size-5 accent-brand-600"
                    />
                    {t('labs.payOnlineOption')}
                  </label>
                  <p className="text-xs text-ink-muted">
                    {payMethod === 'online' ? t('labs.payOnlineNote') : t('labs.payAtLab')}
                  </p>
                </fieldset>
              )}
              {errors.form && (
                <p role="alert" className="text-sm text-danger">
                  {errors.form}
                </p>
              )}
              <label className="flex items-start gap-3 text-sm leading-relaxed text-ink">
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                <span>
                  <span className="font-semibold">{t('labs.acceptNotice')}</span>
                  <span className="mt-1 block text-ink-muted">{t('labs.recordsNote')}</span>
                </span>
              </label>
              <Button
                type="submit"
                size="lg"
                className="w-full"
                loading={book.isPending || pay.isPending}
              >
                {payMethod === 'online' && data.onlinePayment && total > 0
                  ? t('labs.payNow', { amount: money(total) })
                  : t('labs.submit')}
              </Button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
