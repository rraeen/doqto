'use client';

import { PHARMACY_SHOP_RESPONSE_MINUTES } from '@doqto/shared';
import { CheckCircle2, PackageSearch } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { formatE164ForDisplay } from '@/lib/phone';
import { usePharmacyOrder } from '@/lib/pharmacy-checkout';
import { useMe } from '@/lib/session';
import { OrderActions } from './order-actions';
import { OrderLiveInfo } from './order-panels';
import {
  OrderDelivery,
  OrderItemsAndPayment,
  OrderNotices,
  OrderStatusBadge,
  OrderTimeline,
  formatIst,
} from './order-sections';
import { PaymentRetryPanel } from './payment-retry-panel';
import { PharmacyHeader, useMoney } from './pharmacy-shared';

/**
 * One order: the confirmation after paying (`?placed=1`), the status and its timeline, items and
 * the server's bill, payment and refund, address and the pharmacy to call, and what the patient
 * can do (`OrderActions`). Re-reads every 30 seconds while the order is open.
 */
export function OrderPage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const me = useMe();
  const params = useSearchParams();
  const order = usePharmacyOrder(id, Boolean(me.data));

  if (me.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (!me.data) {
    return (
      <EmptyState
        icon={PackageSearch}
        title={t('pharmacy.order.signIn')}
        action={
          <Link
            href={`/login?next=${encodeURIComponent(`/pharmacy/orders/${id}`)}`}
            className={buttonVariants()}
          >
            {t('pharmacy.addresses.signInCta')}
          </Link>
        }
      />
    );
  }
  if (order.isPending) return <Skeleton className="h-48 w-full rounded-3xl" aria-busy />;
  if (order.isError) return <LoadError error={order.error} onRetry={() => void order.refetch()} />;
  const o = order.data;
  if (!o) {
    return (
      <EmptyState
        icon={PackageSearch}
        title={t('pharmacy.order.notFound')}
        action={
          <Link href="/pharmacy/orders" className={buttonVariants({ variant: 'outline' })}>
            {t('pharmacy.order.myOrders')}
          </Link>
        }
      />
    );
  }

  const justPlaced = params.get('placed') === '1' && o.status !== 'payment_pending';
  const waiting = o.status === 'payment_pending';

  return (
    <div className="space-y-5">
      <PharmacyHeader title={t('pharmacy.order.title', { number: o.number })} />

      {justPlaced && (
        <section
          role="status"
          className="neu-card flex items-start gap-3 rounded-3xl border border-success/30 p-5"
        >
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />
          <div>
            <h2 className="font-semibold text-ink">{t('pharmacy.order.placedTitle')}</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {t('pharmacy.order.placedBody', {
                shop: o.shop.name,
                minutes: PHARMACY_SHOP_RESPONSE_MINUTES,
              })}
            </p>
          </div>
        </section>
      )}

      {justPlaced && o.cod && (
        <p role="status" className="text-sm font-medium text-ink">
          {t('pharmacy.order.placedCod', { amount: money(o.cod.amountDuePaise) })}
        </p>
      )}

      {waiting && <PaymentRetryPanel order={o} onPaid={() => void order.refetch()} />}

      <div className="flex flex-wrap items-center gap-2">
        <OrderStatusBadge status={o.status} />
        <span className="text-sm text-ink-muted">
          {o.shop.name} · {t('pharmacy.order.placedOn', { date: formatIst(o.placedAt, locale) })}
        </span>
      </div>

      <OrderLiveInfo order={o} />
      <OrderNotices order={o} />

      {o.status === 'placed' && (
        <section
          aria-labelledby="order-next"
          className="neu-card space-y-2 rounded-3xl p-5 text-sm"
        >
          <h2 id="order-next" className="text-lg font-semibold text-ink">
            {t('pharmacy.order.nextTitle')}
          </h2>
          <ol className="list-decimal space-y-1 pl-5 text-ink">
            <li>{t('pharmacy.order.next1', { minutes: PHARMACY_SHOP_RESPONSE_MINUTES })}</li>
            <li>
              {t(o.fulfilment === 'pickup' ? 'pharmacy.order.nextPickup2' : 'pharmacy.order.next2')}
            </li>
            <li>
              {t(o.fulfilment === 'pickup' ? 'pharmacy.order.nextPickup3' : 'pharmacy.order.next3')}
            </li>
          </ol>
          <p className="text-ink-muted">{t('pharmacy.order.refundNote')}</p>
        </section>
      )}

      <OrderTimeline order={o} />
      <OrderItemsAndPayment order={o} />
      <OrderDelivery order={o} phone={formatE164ForDisplay(o.phone)} />
      <OrderActions order={o} />

      <div className="flex flex-wrap gap-2">
        <Link href="/pharmacy/orders" className={buttonVariants({ variant: 'outline' })}>
          {t('pharmacy.order.myOrders')}
        </Link>
        <Link href="/pharmacy" className={buttonVariants({ variant: 'ghost' })}>
          {t('pharmacy.cart.continueShopping')}
        </Link>
      </div>
    </div>
  );
}
