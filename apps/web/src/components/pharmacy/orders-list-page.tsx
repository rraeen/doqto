'use client';

import { PackageSearch } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { usePharmacyOrders } from '@/lib/pharmacy-checkout';
import { useMe } from '@/lib/session';
import { OrderStatusBadge, formatIst } from './order-sections';
import { PharmacyHeader, useMoney } from './pharmacy-shared';

type Filter = 'all' | 'active' | 'past';
const TABS: {
  id: Filter;
  key: 'pharmacy.order.tabAll' | 'pharmacy.order.tabActive' | 'pharmacy.order.tabPast';
}[] = [
  { id: 'all', key: 'pharmacy.order.tabAll' },
  { id: 'active', key: 'pharmacy.order.tabActive' },
  { id: 'past', key: 'pharmacy.order.tabPast' },
];

/**
 * My orders: open orders first, then the newest, with All, Active and Past tabs and "Show more"
 * paging. The list re-reads every 30 seconds while any order shown is open.
 */
export function OrdersListPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const me = useMe();
  const [filter, setFilter] = useState<Filter>('all');
  const orders = usePharmacyOrders(filter, Boolean(me.data));
  const header = <PharmacyHeader title={t('pharmacy.order.listTitle')} />;

  if (me.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (!me.data) {
    return (
      <div>
        {header}
        <EmptyState
          icon={PackageSearch}
          title={t('pharmacy.order.signIn')}
          action={
            <Link
              href={`/login?next=${encodeURIComponent('/pharmacy/orders')}`}
              className={buttonVariants()}
            >
              {t('pharmacy.addresses.signInCta')}
            </Link>
          }
        />
      </div>
    );
  }

  const items = orders.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      {header}

      <div role="tablist" aria-label={t('pharmacy.order.tabsLabel')} className="flex gap-2">
        {TABS.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`orders-tab-${tab.id}`}
              aria-selected={active}
              aria-controls="orders-panel"
              onClick={() => setFilter(tab.id)}
              className={
                active
                  ? 'neu-inset min-h-tap flex-1 rounded-full px-4 text-sm font-bold text-brand-700'
                  : 'neu-raised min-h-tap flex-1 rounded-full px-4 text-sm font-medium text-ink'
              }
            >
              {t(tab.key)}
            </button>
          );
        })}
      </div>

      <div id="orders-panel" role="tabpanel" aria-labelledby={`orders-tab-${filter}`}>
        {orders.isPending ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-24 w-full rounded-3xl" />
            <Skeleton className="h-24 w-full rounded-3xl" />
          </div>
        ) : orders.isError ? (
          <LoadError error={orders.error} onRetry={() => void orders.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={PackageSearch}
            title={
              filter === 'active'
                ? t('pharmacy.order.emptyActive')
                : filter === 'past'
                  ? t('pharmacy.order.emptyPast')
                  : t('pharmacy.order.listEmpty')
            }
            action={
              filter === 'all' && (
                <Link href="/pharmacy" className={buttonVariants()}>
                  {t('pharmacy.checkout.emptyCta')}
                </Link>
              )
            }
          />
        ) : (
          <>
            <ul className="space-y-3">
              {items.map((o) => (
                <li key={o.id} className="neu-card relative space-y-1 rounded-3xl p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/pharmacy/orders/${o.id}`}
                      className="font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      {o.number}
                    </Link>
                    <OrderStatusBadge status={o.status} />
                  </div>
                  <p className="text-sm text-ink-muted">
                    {o.shopName} · {t('pharmacy.order.listItems', { count: o.itemCount })} ·{' '}
                    {money(o.totalPaise)}
                  </p>
                  <p className="text-xs text-ink-muted">{formatIst(o.placedAt, locale)}</p>
                </li>
              ))}
            </ul>
            {orders.hasNextPage && (
              <div className="mt-4 text-center">
                <Button
                  variant="outline"
                  loading={orders.isFetchingNextPage}
                  onClick={() => void orders.fetchNextPage()}
                >
                  {t('pharmacy.shop.loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
