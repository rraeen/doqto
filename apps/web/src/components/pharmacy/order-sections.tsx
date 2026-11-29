'use client';

import type { PharmacyOrder, PharmacyOrderStatus } from '@doqto/shared';
import { Phone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n/provider';
import { BillSummary } from './bill-summary';
import { useMoney } from './pharmacy-shared';

/** A time in India (IST), in the person's language: "28 Nov, 3:05 pm". */
export function formatIst(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const BAD: PharmacyOrderStatus[] = ['rejected', 'cancelled', 'expired'];

/** The status as words (never colour alone), with a tone for a quick look. */
export function OrderStatusBadge({ status }: { status: PharmacyOrderStatus }) {
  const { t } = useI18n();
  return (
    <Badge tone={BAD.includes(status) ? 'danger' : status === 'delivered' ? 'success' : 'info'}>
      {t(`pharmacy.order.status.${status}`)}
    </Badge>
  );
}

/** What happened and when, from the order's status history, oldest first. */
export function OrderTimeline({ order }: { order: PharmacyOrder }) {
  const { t, locale } = useI18n();
  return (
    <section aria-labelledby="order-timeline" className="neu-card space-y-3 rounded-3xl p-5">
      <h2 id="order-timeline" className="text-lg font-semibold text-ink">
        {t('pharmacy.order.timelineTitle')}
      </h2>
      <ol className="space-y-3">
        {order.statusHistory.map((entry, i) => {
          const last = i === order.statusHistory.length - 1;
          return (
            <li key={`${entry.status}-${entry.at}`} className="flex gap-3">
              <span
                aria-hidden
                className={
                  last
                    ? 'mt-1.5 size-3 shrink-0 rounded-full bg-brand-600'
                    : 'mt-1.5 size-3 shrink-0 rounded-full bg-line'
                }
              />
              <div className="min-w-0 text-sm">
                <p className={last ? 'font-semibold text-ink' : 'text-ink'}>
                  {t(`pharmacy.order.status.${entry.status}`)}
                  {last && <span className="sr-only"> ({t('pharmacy.order.timelineTitle')})</span>}
                </p>
                <p className="text-xs text-ink-muted">{formatIst(entry.at, locale)}</p>
                {entry.status === 'delivered' && order.receivedBy && (
                  <p className="text-ink">
                    {order.receivedByRelation
                      ? t('pharmacy.order.receivedByLineRelation', {
                          name: order.receivedBy,
                          relation: t(`pharmacy.order.relation.${order.receivedByRelation}`),
                        })
                      : t('pharmacy.order.receivedByLine', { name: order.receivedBy })}
                  </p>
                )}
                {entry.note && (
                  <p className="text-ink-muted">
                    {t('pharmacy.order.reasonLine', { reason: entry.note })}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The items as they were ordered, the server's bill, and how it was paid (with any refund). */
export function OrderItemsAndPayment({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const money = useMoney();
  const pay = order.payment;
  return (
    <section aria-labelledby="order-items" className="neu-card space-y-3 rounded-3xl p-5">
      <h2 id="order-items" className="text-lg font-semibold text-ink">
        {t('pharmacy.order.itemsTitle')}
      </h2>
      <ul className="space-y-1 text-sm text-ink">
        {order.items.map((i) => (
          <li key={i.productId} className="flex justify-between gap-3">
            <span className={i.unavailable ? 'min-w-0 text-ink-muted line-through' : 'min-w-0'}>
              {t('pharmacy.checkout.lineQty', { name: i.name, qty: i.qty })}
              {i.unavailable && (
                <span className="ml-2 no-underline">
                  <Badge tone="warning">{t('pharmacy.order.unavailableTag')}</Badge>
                </span>
              )}
            </span>
            <span className={i.unavailable ? 'shrink-0 text-ink-muted line-through' : 'shrink-0'}>
              {money(i.linePaise)}
            </span>
          </li>
        ))}
      </ul>
      <BillSummary bill={order.bill} totalLabel={t('pharmacy.cart.total')} />
      <div className="space-y-0.5 border-t border-line pt-2 text-sm">
        <p className="font-medium text-ink">{t('pharmacy.order.paymentTitle')}</p>
        <p className="text-ink-muted">
          {order.cod
            ? order.cod.cashStatus === 'pending'
              ? t('pharmacy.order.codDue', { amount: money(order.cod.amountDuePaise) })
              : t('pharmacy.order.codPaid')
            : t(`pharmacy.order.payment.${pay.status}`)}
        </p>
        {pay.refundedPaise > 0 && (
          <p className="text-success">
            {t('pharmacy.order.refundAmount', { amount: money(pay.refundedPaise) })}
          </p>
        )}
      </div>
    </section>
  );
}

/** Where it is going, who to call, and what the patient wrote. */
export function OrderDelivery({ order, phone }: { order: PharmacyOrder; phone: string }) {
  const { t } = useI18n();
  const a = order.address;
  return (
    <>
      {a && (
        <section
          aria-labelledby="order-address"
          className="neu-card space-y-1 rounded-3xl p-5 text-sm"
        >
          <h2 id="order-address" className="text-lg font-semibold text-ink">
            {t('pharmacy.order.addressTitle')}
          </h2>
          <p className="font-medium text-ink">{a.name}</p>
          <p className="text-ink-muted">{[a.line1, a.line2].filter(Boolean).join(', ')}</p>
          <p className="text-ink-muted">
            {a.city}, {a.state} {a.pincode}
          </p>
          <p className="text-ink-muted">{t('pharmacy.order.phoneLine', { phone })}</p>
          {order.note && (
            <p className="text-ink-muted">{t('pharmacy.order.noteLine', { note: order.note })}</p>
          )}
        </section>
      )}
      <section aria-labelledby="order-shop" className="neu-card space-y-1 rounded-3xl p-5 text-sm">
        <h2 id="order-shop" className="text-lg font-semibold text-ink">
          {t('pharmacy.order.shopTitle')}
        </h2>
        <p className="font-medium text-ink">{order.shop.name}</p>
        <p className="text-ink-muted">{order.shop.addressLine}</p>
        <a
          href={`tel:${order.shop.phone}`}
          className="inline-flex min-h-tap items-center gap-2 font-medium text-brand-700"
        >
          <Phone className="size-4" aria-hidden />
          {t('pharmacy.order.callShop', { shop: order.shop.name })}
        </a>
      </section>
    </>
  );
}

/** What the shop and Doqto have done about unavailable items and problem reports (read only here). */
export function OrderNotices({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const money = useMoney();
  const fill = order.partialFill;
  const dispute = order.dispute;
  if (!fill && !dispute && !(order.reason && order.status !== 'delivered')) return null;
  return (
    <div className="space-y-2" aria-live="polite">
      {order.reason && ['rejected', 'cancelled', 'expired'].includes(order.status) && (
        <p className="rounded-2xl bg-danger-bg px-4 py-3 text-sm text-danger">
          {t('pharmacy.order.reasonLine', { reason: order.reason })}
        </p>
      )}
      {fill && (
        <p
          role={fill.status === 'awaiting_patient' ? 'alert' : undefined}
          className="rounded-2xl bg-warning-bg px-4 py-3 text-sm text-warning"
        >
          {fill.status === 'awaiting_patient' && t('pharmacy.order.partialWaiting')}
          {fill.status === 'accepted' &&
            t('pharmacy.order.partialAccepted', { amount: money(fill.refundPaise) })}
          {fill.status === 'declined' && t('pharmacy.order.partialDeclined')}
          {fill.status === 'expired' && t('pharmacy.order.partialExpired')}
        </p>
      )}
      {dispute && (
        <p className="rounded-2xl bg-info-bg px-4 py-3 text-sm text-info">
          {t('pharmacy.order.problemLine', {
            kind: t(`pharmacy.order.problemKind.${dispute.kind}`),
            status: t(`pharmacy.order.problemStatus.${dispute.status}`),
          })}
        </p>
      )}
    </div>
  );
}
