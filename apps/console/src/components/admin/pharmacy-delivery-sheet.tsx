'use client';

import { OBJECT_ID_REGEX } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { useQueries } from '@tanstack/react-query';
import Link from 'next/link';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import {
  getPharmacyDeliveryClient,
  pharmacyDeliveryKey,
  type PharmacyDeliveryClient,
} from '@/lib/api/pharmacy-delivery';

/** At most this many orders on one sheet. */
export const SHEET_MAX = 50;

/** The order ids of `?ids=a,b,c`: only well-formed ids, no repeats, at most `SHEET_MAX`. */
export function parseSheetIds(raw: string | undefined): string[] {
  const ids = (raw ?? '').split(',').filter((x) => OBJECT_ID_REGEX.test(x));
  return [...new Set(ids)].slice(0, SHEET_MAX);
}

/**
 * A plain page to print before a round (PH-52): one block per order with where to collect, where
 * to deliver, the phone and the items. It never shows the delivery code or payment details.
 */
export function PharmacyDeliverySheet({
  ids,
  client = getPharmacyDeliveryClient(),
  printedAt = new Date(),
}: {
  ids: readonly string[];
  client?: PharmacyDeliveryClient;
  printedAt?: Date;
}) {
  const t = useT();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...pharmacyDeliveryKey, 'one', id],
      queryFn: () => client.get(id),
    })),
  });
  const back = (
    <Link
      href={`${basePath}/pharmacy-orders`}
      className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline"
    >
      {t('pharmacyDelivery.sheetBack')}
    </Link>
  );
  if (ids.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink-muted">{t('pharmacyDelivery.sheetNone')}</p>
        {back}
      </div>
    );
  }
  if (results.some((r) => r.isPending)) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('pharmacyDelivery.loading')}
      </p>
    );
  }
  const orders = results.flatMap((r) => (r.data ? [r.data] : []));
  const sorted = [...orders].sort((a, b) => Date.parse(a.placedAt) - Date.parse(b.placedAt));
  return (
    <article className="mx-auto max-w-3xl bg-white p-4 text-sm print:max-w-none print:p-0">
      <div className="mb-4 flex items-center justify-between gap-3 print:hidden">
        {back}
        <Button className="min-h-11 px-4" onClick={() => window.print()}>
          {t('pharmacyDelivery.sheetPrint')}
        </Button>
      </div>
      <h1 className="text-xl font-semibold text-ink">{t('pharmacyDelivery.sheetTitle')}</h1>
      <p className="mb-4 text-ink-muted">
        {t('pharmacyDelivery.sheetCount', { n: sorted.length })} ·{' '}
        {t('pharmacyDelivery.sheetPrinted', {
          when: new Intl.DateTimeFormat('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(printedAt),
        })}
      </p>
      <ol className="space-y-4">
        {sorted.map((o) => (
          <li key={o.id} className="break-inside-avoid border border-ink p-3">
            <div className="flex justify-between gap-2">
              <span className="font-semibold">{o.number}</span>
              {o.status !== 'dispatched' && (
                <span className="text-danger">{t('pharmacyDelivery.sheetNotReady')}</span>
              )}
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
              <div>
                <p className="text-xs uppercase text-ink-muted">
                  {t('pharmacyDelivery.sheetFrom')}
                </p>
                <p className="font-medium">{o.shop.name}</p>
                <p>{[o.shop.addressLine, o.shop.city].filter(Boolean).join(', ')}</p>
                <p>{o.shop.phone}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-ink-muted">{t('pharmacyDelivery.sheetTo')}</p>
                <p className="font-medium">{o.patientName}</p>
                <p>
                  {o.address
                    ? [o.address.line1, o.address.line2, `${o.address.city} ${o.address.pincode}`]
                        .filter(Boolean)
                        .join(', ')
                    : t('pharmacyDelivery.pickupOrder')}
                </p>
                <p>{o.patientPhone}</p>
              </div>
            </div>
            <p className="mt-2">{o.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</p>
            <p className="mt-3 border-t border-ink pt-1 text-xs">
              {t('pharmacyDelivery.sheetSign')}
            </p>
          </li>
        ))}
      </ol>
    </article>
  );
}
