'use client';

import type { LabInvoice } from '@doqto/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText, Printer } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import { labsApi } from '@/lib/api/lazy';
import { formatRupees } from '@/lib/money';
import './lab-invoice.css';

/** `2026-11-28` as `28-11-2026`. */
const dmy = (day: string): string => day.split('-').reverse().join('-');

/**
 * LB-38: the invoice of a paid lab booking, for the patient to print or save as a PDF. The browser
 * makes the PDF (as LB-32), so Hindi prints with the screen's fonts; the server PDF writer cannot
 * print Devanagari. The tax treatment is not confirmed, and the sheet says so.
 */
export function LabInvoiceView({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const q = useQuery({
    queryKey: ['me', 'lab-bookings', id, 'invoice'],
    queryFn: ({ signal }) => labsApi.getMyLabInvoice(id, signal),
    retry: (n, e) => !isApiError(e) && n < 2,
  });
  const back = (
    <Link
      href={`/lab-bookings/${id}`}
      className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden /> {t('labs.invoice.back')}
    </Link>
  );

  if (q.isPending) {
    return (
      <div aria-busy>
        <Skeleton className="h-72 w-full rounded-3xl" />
      </div>
    );
  }
  if (q.isError) {
    const status = isApiError(q.error) ? q.error.status : 0;
    if (status === 404 || status === 409) {
      return (
        <div className="space-y-4">
          {back}
          <EmptyState
            icon={FileText}
            title={status === 409 ? t('labs.invoice.notReady') : t('labs.invoice.unavailable')}
          />
        </div>
      );
    }
    return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  }

  return (
    <div className="space-y-4">
      {back}
      <LabInvoiceSheet
        inv={q.data}
        money={(p) => formatRupees(p, locale === 'hi' ? 'hi-IN' : 'en-IN')}
      />
      <Button size="lg" className="w-full" onClick={() => window.print()}>
        <Printer className="size-5" aria-hidden /> {t('labs.invoice.print')}
      </Button>
    </div>
  );
}

function LabInvoiceSheet({ inv, money }: { inv: LabInvoice; money: (p: number) => string }) {
  const { t } = useI18n();
  const paidBy =
    inv.paymentMethod === 'online'
      ? t('labs.invoice.paidOnline')
      : t('labs.invoice.paidAtLab', {
          mode: inv.paymentMode
            ? t(`labs.invoice.mode_${inv.paymentMode}` as 'labs.invoice.mode_cash')
            : '',
        });
  return (
    <article id="lab-invoice" className="space-y-4 rounded-3xl border border-line bg-white p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-xl font-bold text-ink">{t('labs.invoice.title')}</h1>
        <dl className="text-right text-sm">
          <div>
            <dt className="inline text-ink-muted">{t('labs.invoice.number')} </dt>
            <dd className="inline font-semibold text-ink">{inv.number}</dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">{t('labs.invoice.date')} </dt>
            <dd className="inline text-ink">{dmy(inv.issuedOn)}</dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">{t('labs.invoice.code')} </dt>
            <dd className="inline text-ink">{inv.bookingCode}</dd>
          </div>
        </dl>
      </header>
      <p role="note" className="rounded-xl border border-warning p-2 text-sm font-semibold text-ink">
        {t('labs.invoice.taxPending')}
      </p>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <p className="text-ink-muted">{t('labs.invoice.from')}</p>
          <p className="font-semibold text-ink">{inv.lab.name}</p>
          <p className="text-ink">{[inv.lab.address, inv.lab.city].filter(Boolean).join(', ')}</p>
        </div>
        <div>
          <p className="text-ink-muted">{t('labs.invoice.billedTo')}</p>
          <p className="font-semibold text-ink">{inv.patientName}</p>
        </div>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-ink-muted">
            <th className="py-1 font-medium">{t('labs.invoice.test')}</th>
            <th className="py-1 text-right font-medium">{t('labs.invoice.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l, i) => (
            <tr key={`${i}-${l.name}`} className="border-b border-line">
              <td className="py-1 text-ink">{l.name}</td>
              <td className="py-1 text-right tabular-nums text-ink">{money(l.pricePaise)}</td>
            </tr>
          ))}
          {inv.adjustmentPaise !== 0 && (
            <tr className="border-b border-line">
              <td className="py-1 text-ink">{t('labs.invoice.adjustment')}</td>
              <td className="py-1 text-right tabular-nums text-ink">{money(inv.adjustmentPaise)}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <th className="py-2 text-left text-ink">{t('labs.invoice.total')}</th>
            <td className="py-2 text-right font-bold tabular-nums text-ink">
              {money(inv.totalPaise)}
            </td>
          </tr>
        </tfoot>
      </table>
      <div className="space-y-1 text-sm text-ink">
        <p>{paidBy}</p>
        <p>
          {inv.taxPaise > 0
            ? t('labs.invoice.tax', {
                percent: inv.taxPercent,
                tax: money(inv.taxPaise),
                taxable: money(inv.taxablePaise),
              })
            : t('labs.invoice.taxNone')}
        </p>
        {inv.refund && (
          <p className="font-semibold">
            {t('labs.invoice.refunded', {
              amount: money(inv.refund.amountPaise),
              date: dmy(inv.refund.on),
            })}
          </p>
        )}
      </div>
    </article>
  );
}
