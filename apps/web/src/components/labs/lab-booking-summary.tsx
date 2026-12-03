'use client';

import { ArrowLeft, FlaskConical, LogIn, Printer } from 'lucide-react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { useMyLabBooking } from '@/lib/labs';
import { formatRupees } from '@/lib/money';
import { useMe } from '@/lib/session';
import './lab-booking-summary.css';

/**
 * LB-32: a record of one booking that the patient can print or save as a PDF. The browser makes the
 * PDF, so Hindi prints with the same fonts as the screen.
 */
export function LabBookingSummary({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const me = useMe();
  const q = useMyLabBooking(id, Boolean(me.data));
  const money = (p: number) => formatRupees(p, locale === 'hi' ? 'hi-IN' : 'en-IN');

  if (me.isPending || (me.data && q.isPending)) {
    return (
      <div aria-busy>
        <Skeleton className="h-72 w-full rounded-3xl" />
      </div>
    );
  }
  if (me.isError) return <LoadError error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) {
    return (
      <EmptyState
        icon={LogIn}
        title={t('labs.signInBody')}
        action={
          <Link
            href={`/login?next=${encodeURIComponent(`/lab-bookings/${id}/summary`)}`}
            className={buttonVariants({ size: 'lg', className: 'w-auto px-10' })}
          >
            {t('home.signIn')}
          </Link>
        }
      />
    );
  }
  if (q.isError || !q.data) {
    return (
      <EmptyState
        icon={FlaskConical}
        title={t('labs.detailsNotFound')}
        action={
          <Link
            href="/lab-bookings"
            className={buttonVariants({ size: 'lg', className: 'w-auto px-10' })}
          >
            {t('labs.myBookings')}
          </Link>
        }
      />
    );
  }

  const b = q.data;
  const mode = b.collection.mode === 'home' ? t('labs.homeVisit') : t('labs.visit');
  const when = t('labs.when', {
    date: b.collection.date,
    window: t(`labs.window_${b.collection.window}` as const),
  });
  const facts: [string, string][] = [
    [t('labs.summary.lab'), `${b.lab.name}, ${b.lab.city}`],
    [t('labs.summary.code'), b.code],
    [t('labs.summary.patient'), b.patientName],
    // A printed record of a cancelled or unpaid booking must not read like a live one.
    [t('labs.summary.status'), t(`labs.status.${b.status}` as 'labs.status.requested')],
    [t('labs.summary.when'), `${mode} · ${when}`],
  ];
  if (b.collection.address) facts.push([t('labs.summary.address'), b.collection.address]);

  return (
    <div className="space-y-4">
      <Link
        href={`/lab-bookings/${id}`}
        className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t('labs.summary.back')}
      </Link>

      <article
        id="lab-booking-summary"
        className="space-y-4 rounded-3xl border border-line bg-white p-5"
      >
        <header className="space-y-1">
          <h1 className="text-xl font-bold text-ink">{t('labs.summary.title')}</h1>
          <p className="text-sm font-semibold text-ink">{t('labs.summary.notInvoice')}</p>
        </header>
        <dl className="space-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="text-right font-medium text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <section aria-label={t('labs.catalogueTitle')} className="space-y-2">
          <ul className="divide-y divide-line border-t border-line">
            {b.items.map((i) => (
              <li key={i.testId} className="flex justify-between gap-3 py-2 text-sm text-ink">
                <span>{i.name}</span>
                <span>{money(i.pricePaise)}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line pt-2 text-right text-sm font-bold text-ink">
            {t('labs.total', { amount: money(b.totalPaise) })}
          </p>
          {b.onlinePayment?.status === 'paid' ? (
            <p className="text-right text-sm text-ink">
              {t('labs.paidOnline', { amount: money(b.onlinePayment.amountPaise) })}
            </p>
          ) : b.payment ? (
            <p className="text-right text-sm text-ink">
              {t('labs.paidAtLab', { amount: money(b.payment.amountPaise) })}
            </p>
          ) : null}
        </section>
      </article>

      <Button size="lg" className="w-full" onClick={() => window.print()}>
        <Printer className="size-5" aria-hidden /> {t('labs.summary.print')}
      </Button>
    </div>
  );
}
