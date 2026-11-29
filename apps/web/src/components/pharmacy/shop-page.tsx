'use client';

import { ArrowLeft, Phone, Search, Store } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { usePharmacyProducts, usePharmacyShop } from '@/lib/pharmacy';
import { useDebounced } from '@/lib/records';
import { ProductCard } from './product-card';
import { PharmacyHeader, useCartAdder, useCategoryLabel, useMoney } from './pharmacy-shared';

/** One pharmacy: its details, a category filter, search, and the product grid with add to cart. */
export function ShopPage({ slug }: { slug: string }) {
  const { t } = useI18n();
  const money = useMoney();
  const router = useRouter();
  const params = useSearchParams();
  const category = params.get('category') ?? '';
  const [search, setSearch] = useState('');
  const [inStock, setInStock] = useState(false);
  const adder = useCartAdder();
  const categoryLabel = useCategoryLabel();

  const shop = usePharmacyShop(slug);
  const q = useDebounced(search, 300).trim();
  const products = usePharmacyProducts(slug, {
    ...(category ? { category } : {}),
    ...(q.length >= 2 ? { q } : {}),
    ...(inStock ? { inStock: 'true' as const } : {}),
    limit: 12,
  });
  const items = products.data?.pages.flatMap((p) => p.items) ?? [];
  const total = products.data?.pages[0]?.total ?? 0;

  const back = (
    <Link
      href="/pharmacy"
      className="inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('pharmacy.shop.backToList')}
    </Link>
  );

  if (shop.isPending) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-24 w-full rounded-3xl" />
        <Skeleton className="h-40 w-full rounded-3xl" />
      </div>
    );
  }
  if (shop.isError) return <LoadError error={shop.error} onRetry={() => void shop.refetch()} />;
  if (!shop.data) {
    return (
      <div>
        {back}
        <EmptyState icon={Store} title={t('pharmacy.shop.notFound')} />
      </div>
    );
  }
  const s = shop.data;

  const setCategory = (slugValue: string) => {
    const next = new URLSearchParams(params.toString());
    if (slugValue) next.set('category', slugValue);
    else next.delete('category');
    router.replace(`/pharmacy/${slug}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <PharmacyHeader title={s.name} back={back} />

      <section
        aria-label={t('pharmacy.shop.about')}
        className="neu-card space-y-2 rounded-3xl p-5 text-sm"
      >
        <div className="flex flex-wrap items-center gap-2">
          {s.open ? (
            <Badge tone="success">{t('pharmacy.openNow', { time: s.closesAt ?? '' })}</Badge>
          ) : (
            <Badge tone="neutral">{t('pharmacy.closed')}</Badge>
          )}
          {s.deliveryEnabled ? (
            <Badge tone="info">
              {s.freeDeliveryAbovePaise !== null
                ? t('pharmacy.freeDeliveryAbove', { amount: money(s.freeDeliveryAbovePaise) })
                : t('pharmacy.deliveryFee', { amount: money(s.deliveryFeePaise) })}
            </Badge>
          ) : (
            <Badge tone="neutral">{t('pharmacy.pickupOnly')}</Badge>
          )}
          {s.deliveryEnabled && <Badge>{t('pharmacy.eta', { minutes: s.etaMinutes })}</Badge>}
          {s.deliveryEnabled && s.minOrderPaise > 0 && (
            <Badge>{t('pharmacy.minOrder', { amount: money(s.minOrderPaise) })}</Badge>
          )}
        </div>
        {s.about && <p className="text-ink">{s.about}</p>}
        <p className="text-ink-muted">
          {t('pharmacy.shop.address')}: {s.addressLine}, {s.pincode}
        </p>
        <p className="text-ink-muted">
          {t('pharmacy.shop.licence', { number: s.drugLicenceNumber })}
        </p>
        {s.phone && (
          <a
            href={`tel:${s.phone}`}
            className="inline-flex min-h-tap items-center gap-2 font-medium text-brand-700"
          >
            <Phone className="size-4" aria-hidden />
            {t('pharmacy.shop.phone')}
          </a>
        )}
      </section>

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-ink-muted"
          aria-hidden
        />
        <Input
          type="search"
          className="pl-12"
          aria-label={t('pharmacy.shop.searchInShop')}
          placeholder={t('pharmacy.shop.searchInShop')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <nav aria-label={t('pharmacy.categoriesTitle')}>
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {[{ slug: '', name: t('pharmacy.allCategories') }, ...s.categories].map((c) => {
            const active = category === c.slug;
            return (
              <li key={c.slug || 'all'} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(c.slug)}
                  className={
                    active
                      ? 'neu-inset min-h-tap rounded-full px-4 text-sm font-bold text-brand-700'
                      : 'neu-raised min-h-tap rounded-full px-4 text-sm font-medium text-ink'
                  }
                >
                  {categoryLabel(c.name)}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <label className="flex min-h-tap items-center gap-3 text-sm text-ink">
        <input
          type="checkbox"
          className="size-5 accent-brand-600"
          checked={inStock}
          onChange={(e) => setInStock(e.target.checked)}
        />
        {t('pharmacy.shop.inStockOnly')}
      </label>

      {products.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2" aria-busy>
          <Skeleton className="h-40 w-full rounded-3xl" />
          <Skeleton className="h-40 w-full rounded-3xl" />
        </div>
      ) : products.isError ? (
        <LoadError error={products.error} onRetry={() => void products.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Store}
          title={
            category || q || inStock ? t('pharmacy.shop.noMatch') : t('pharmacy.shop.noProducts')
          }
        />
      ) : (
        <>
          <p className="text-sm text-ink-muted" aria-live="polite">
            {t('pharmacy.shop.productsCount', { count: total })}
          </p>
          <ul className="grid gap-4 sm:grid-cols-2">
            {items.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                adding={adder.pendingId === p.id}
                onAdd={(id) => adder.add(id)}
              />
            ))}
          </ul>
          {products.hasNextPage && (
            <div className="text-center">
              <Button
                variant="outline"
                loading={products.isFetchingNextPage}
                onClick={() => void products.fetchNextPage()}
              >
                {t('pharmacy.shop.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}

      <p className="text-xs text-ink-muted">{t('pharmacy.product.disclaimer')}</p>
      {adder.prompt}
    </div>
  );
}
