'use client';

import type { PharmacyCartLine } from '@doqto/shared';
import { Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import {
  cartConflictOf,
  useClearPharmacyCart,
  usePharmacyCart,
  useRemovePharmacyCartItem,
  useUpdatePharmacyCartItem,
} from '@/lib/pharmacy';
import { useMe } from '@/lib/session';
import { PharmacyHeader, useMoney } from './pharmacy-shared';

/**
 * The cart: quantities, remove, and the bill exactly as the server worked it out. Checkout,
 * payment and orders are Phase 3, so the checkout button is disabled and says so.
 */
export function CartPage() {
  const { t } = useI18n();
  const money = useMoney();
  const me = useMe();
  const cart = usePharmacyCart(Boolean(me.data));
  const update = useUpdatePharmacyCartItem();
  const remove = useRemovePharmacyCartItem();
  const clear = useClearPharmacyCart();

  const header = <PharmacyHeader title={t('pharmacy.cart.title')} addressesLink />;

  if (me.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (!me.data) {
    return (
      <div>
        {header}
        <EmptyState
          icon={ShoppingCart}
          title={t('pharmacy.cart.signIn')}
          action={
            <Link
              href={`/login?next=${encodeURIComponent('/pharmacy/cart')}`}
              className={buttonVariants({ size: 'md' })}
            >
              {t('pharmacy.cart.signInCta')}
            </Link>
          }
        />
      </div>
    );
  }
  if (cart.isPending) {
    return (
      <div aria-busy>
        {header}
        <Skeleton className="h-40 w-full rounded-3xl" />
      </div>
    );
  }
  if (cart.isError) return <LoadError error={cart.error} onRetry={() => void cart.refetch()} />;

  const c = cart.data;
  if (c.lines.length === 0) {
    return (
      <div>
        {header}
        <EmptyState
          icon={ShoppingCart}
          title={t('pharmacy.cart.empty')}
          description={t('pharmacy.cart.emptyHint')}
          action={
            <Link href="/pharmacy" className={buttonVariants({ size: 'md' })}>
              {t('pharmacy.cart.continueShopping')}
            </Link>
          }
        />
      </div>
    );
  }

  const fail = (err: unknown) => {
    const details = cartConflictOf(err);
    toast(
      details?.reason === 'not_enough_stock'
        ? t('pharmacy.cart.conflict.not_enough_stock', { count: details.availableQty ?? 0 })
        : t('pharmacy.cart.changeError'),
    );
  };
  const setQty = (line: PharmacyCartLine, qty: number) =>
    update.mutate({ productId: line.productId, qty }, { onError: fail });
  const bill = c.bill;

  return (
    <div className="space-y-5">
      {header}
      {c.shop && (
        <p className="text-sm font-medium text-ink-muted">
          <Link
            href={`/pharmacy/${c.shop.slug}`}
            className="text-brand-700 underline-offset-2 hover:underline"
          >
            {t('pharmacy.cart.fromShop', { shop: c.shop.name })}
          </Link>
        </p>
      )}

      <ul className="space-y-3">
        {c.lines.map((line) => {
          const busy = update.isPending || remove.isPending;
          return (
            <li key={line.productId} className="neu-card space-y-2 rounded-3xl p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{line.name}</p>
                  <p className="text-sm text-ink-muted">
                    {[line.strength, line.packSize].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <p
                  className={line.issue ? 'text-ink-muted line-through' : 'font-semibold text-ink'}
                >
                  {money(line.linePaise)}
                </p>
              </div>
              {line.issue && (
                <p role="alert" className="text-sm font-medium text-danger">
                  {line.issue === 'not_enough_stock'
                    ? t('pharmacy.cart.issue.not_enough_stock', { count: line.availableQty })
                    : t(('pharmacy.cart.issue.' + line.issue) as Parameters<typeof t>[0])}
                </p>
              )}
              <div className="flex items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t('pharmacy.cart.quantityOf', { name: line.name })}
                  className="flex items-center gap-1"
                >
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    aria-label={`${t('pharmacy.cart.quantityOf', { name: line.name })} -`}
                    disabled={busy || line.qty <= 1}
                    onClick={() => setQty(line, line.qty - 1)}
                  >
                    <Minus className="size-5" aria-hidden />
                  </Button>
                  <span
                    className="min-w-8 text-center font-semibold tabular-nums"
                    aria-live="polite"
                  >
                    {line.qty}
                  </span>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    aria-label={`${t('pharmacy.cart.quantityOf', { name: line.name })} +`}
                    disabled={busy || line.issue !== null || line.qty >= line.availableQty}
                    onClick={() => setQty(line, line.qty + 1)}
                  >
                    <Plus className="size-5" aria-hidden />
                  </Button>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t('pharmacy.cart.remove', { name: line.name })}
                  disabled={busy}
                  onClick={() => remove.mutate(line.productId, { onError: fail })}
                >
                  <Trash2 className="size-4" aria-hidden />
                  {t('pharmacy.cart.remove', { name: '' }).trim()}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <section
        aria-label={t('pharmacy.cart.total')}
        className="neu-card space-y-2 rounded-3xl p-5 text-sm"
      >
        <Row label={t('pharmacy.cart.items')} value={money(bill.itemsPaise)} />
        <Row
          label={t('pharmacy.cart.delivery')}
          value={
            bill.freeDeliveryApplied
              ? t('pharmacy.cart.free')
              : t('pharmacy.cart.deliveryAtCheckout')
          }
        />
        {!bill.freeDeliveryApplied && (
          <p className="text-ink-muted">{t('pharmacy.cart.deliveryFeeNote')}</p>
        )}
        <p className="text-ink-muted">
          {t('pharmacy.cart.gstIncluded', { amount: money(bill.gstIncludedPaise) })}
        </p>
        {bill.mrpTotalPaise > bill.itemsPaise && (
          <p className="font-medium text-success">
            {t('pharmacy.cart.youSave', { amount: money(bill.mrpTotalPaise - bill.itemsPaise) })}
          </p>
        )}
        {bill.amountToFreeDeliveryPaise !== null && bill.amountToFreeDeliveryPaise > 0 && (
          <p className="text-ink-muted">
            {t('pharmacy.cart.toFreeDelivery', { amount: money(bill.amountToFreeDeliveryPaise) })}
          </p>
        )}
        {bill.amountToMinimumPaise > 0 && (
          <p className="text-warning">
            {t('pharmacy.cart.toMinimum', {
              amount: money(bill.amountToMinimumPaise),
              min: money(bill.minOrderPaise),
            })}
          </p>
        )}
        <div className="flex items-baseline justify-between border-t border-line pt-2 text-base font-bold text-ink">
          <span>
            {bill.freeDeliveryApplied
              ? t('pharmacy.cart.total')
              : t('pharmacy.cart.totalBeforeDelivery')}
          </span>
          <span>{money(bill.freeDeliveryApplied ? bill.totalPaise : bill.itemsPaise)}</span>
        </div>
      </section>

      {c.blockers.length > 0 && (
        <ul className="space-y-1 text-sm text-danger">
          {c.blockers.map((b) => (
            <li key={b}>{t(('pharmacy.cart.blocker.' + b) as Parameters<typeof t>[0])}</li>
          ))}
        </ul>
      )}

      <div className="space-y-2">
        {c.canCheckout ? (
          <Link href="/pharmacy/checkout" className={buttonVariants({ size: 'lg' })}>
            {t('pharmacy.cart.checkout')}
          </Link>
        ) : (
          <Button type="button" size="lg" disabled>
            {t('pharmacy.cart.checkout')}
          </Button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/pharmacy" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {t('pharmacy.cart.continueShopping')}
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={clear.isPending}
            onClick={() => clear.mutate(undefined, { onError: fail })}
          >
            {t('pharmacy.cart.clear')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between text-ink">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
