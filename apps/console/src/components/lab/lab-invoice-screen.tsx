'use client';

import { isApiError } from '@doqto/api-client';
import { Button } from '@doqto/ui/button';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { useT } from '@/i18n/provider';
import { getLabInvoice, labInvoiceKey } from '@/lib/lab-invoices-api';
import { rupees, useLabUnit } from './lab-shared';
import './lab-invoice.css';

/** `2026-11-28` as `28-11-2026`. */
const dmy = (day: string): string => day.split('-').reverse().join('-');

/**
 * LB-38: the invoice of a paid booking, to print or save as a PDF for the patient. The browser makes
 * the PDF (as the patient's LB-32 summary), so Hindi prints with the screen's fonts; the server PDF
 * writer cannot print Devanagari. The tax treatment is not confirmed, and the sheet says so.
 */
export function LabInvoiceScreen({ bookingId }: { bookingId: string }) {
  const t = useT();
  const { unitId } = useLabUnit();
  const q = useQuery({
    queryKey: labInvoiceKey(unitId ?? '', bookingId),
    queryFn: () => getLabInvoice(unitId!, bookingId),
    enabled: Boolean(unitId),
    retry: (n, e) => !isApiError(e) && n < 2,
  });
  const back = (
    <Link href="/lab/revenue" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
      <ArrowLeft className="size-4" aria-hidden /> {t('lab.invoice.back')}
    </Link>
  );

  if (!unitId || q.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('common.loading')}
      </p>
    );
  }
  if (q.isError) {
    const status = isApiError(q.error) ? q.error.status : 0;
    return (
      <div className="space-y-4">
        {back}
        <p role="alert" className="text-sm text-danger">
          {status === 409
            ? t('lab.invoice.notReady')
            : status === 404
              ? t('lab.invoice.unavailable')
              : t('common.somethingWrong')}
        </p>
      </div>
    );
  }

  const inv = q.data;
  const paidBy =
    inv.paymentMethod === 'online'
      ? t('lab.invoice.paidOnline')
      : t('lab.invoice.paidAtLab', {
          mode: inv.paymentMode
            ? t(`lab.invoice.mode_${inv.paymentMode}` as 'lab.invoice.mode_cash')
            : '',
        });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {back}
      <article id="lab-invoice" className="space-y-4 rounded-sm border border-line bg-white p-5">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-xl font-bold text-ink">{t('lab.invoice.title')}</h1>
          <dl className="text-right text-sm">
            <div>
              <dt className="inline text-ink-muted">{t('lab.invoice.number')} </dt>
              <dd className="inline font-semibold text-ink">{inv.number}</dd>
            </div>
            <div>
              <dt className="inline text-ink-muted">{t('lab.invoice.date')} </dt>
              <dd className="inline text-ink">{dmy(inv.issuedOn)}</dd>
            </div>
            <div>
              <dt className="inline text-ink-muted">{t('lab.invoice.code')} </dt>
              <dd className="inline text-ink">{inv.bookingCode}</dd>
            </div>
          </dl>
        </header>
        <p role="note" className="rounded-sm border border-warning p-2 text-sm font-semibold text-ink">
          {t('lab.invoice.taxPending')}
        </p>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-ink-muted">{t('lab.invoice.from')}</p>
            <p className="font-semibold text-ink">{inv.lab.name}</p>
            <p className="text-ink">{[inv.lab.address, inv.lab.city].filter(Boolean).join(', ')}</p>
          </div>
          <div>
            <p className="text-ink-muted">{t('lab.invoice.billedTo')}</p>
            <p className="font-semibold text-ink">{inv.patientName}</p>
          </div>
        </div>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b border-line text-left text-ink-muted">
              <th className="py-1 font-medium">{t('lab.invoice.test')}</th>
              <th className="py-1 text-right font-medium">{t('lab.invoice.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={`${i}-${l.name}`} className="border-b border-line">
                <td className="py-1 text-ink">{l.name}</td>
                <td className="py-1 text-right text-ink">{rupees(l.pricePaise)}</td>
              </tr>
            ))}
            {inv.adjustmentPaise !== 0 && (
              <tr className="border-b border-line">
                <td className="py-1 text-ink">{t('lab.invoice.adjustment')}</td>
                <td className="py-1 text-right text-ink">{rupees(inv.adjustmentPaise)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th className="py-2 text-left text-ink">{t('lab.invoice.total')}</th>
              <td className="py-2 text-right font-bold text-ink">{rupees(inv.totalPaise)}</td>
            </tr>
          </tfoot>
        </table>
        <div className="space-y-1 text-sm text-ink">
          <p>{paidBy}</p>
          <p>
            {inv.taxPaise > 0
              ? t('lab.invoice.tax', {
                  percent: inv.taxPercent,
                  tax: rupees(inv.taxPaise),
                  taxable: rupees(inv.taxablePaise),
                })
              : t('lab.invoice.taxNone')}
          </p>
          {inv.refund && (
            <p className="font-semibold">
              {t('lab.invoice.refunded', {
                amount: rupees(inv.refund.amountPaise),
                date: dmy(inv.refund.on),
              })}
            </p>
          )}
        </div>
      </article>
      <Button type="button" onClick={() => window.print()}>
        <Printer className="size-4" aria-hidden /> {t('lab.invoice.print')}
      </Button>
    </div>
  );
}
