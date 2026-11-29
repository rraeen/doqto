'use client';

import { PHARMACY_DEFAULT_CATEGORIES, type PharmacyShopCard } from '@doqto/shared';
import { LocateFixed, Pill, Search, Store } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { useDebounced } from '@/lib/records';
import { usePharmacyShops } from '@/lib/pharmacy';
import { PharmacyHeader, useCategoryLabel, useMoney } from './pharmacy-shared';

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Nearby pharmacies: search, a city or "near me", and category tiles that open the nearest shop. */
export function PharmacyHome() {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>();
  const [locating, setLocating] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);

  const q = useDebounced(search, 300).trim();
  const cityValue = useDebounced(city, 400).trim();
  const shops = usePharmacyShops({
    ...(q.length >= 2 ? { q } : {}),
    ...(coords
      ? { near: `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}` }
      : cityValue
        ? { city: cityValue }
        : {}),
    ...(openOnly ? { openNow: 'true' as const } : {}),
  });
  const items = shops.data?.pages.flatMap((p) => p.items) ?? [];

  function locate() {
    if (!('geolocation' in navigator)) {
      toast(t('pharmacy.nearMeDenied'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setCity('');
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setLocating(false);
        setCoords(undefined);
        toast(t('pharmacy.nearMeDenied'));
      },
      { timeout: 8000 },
    );
  }

  const firstShop = items[0];
  const categoryLabel = useCategoryLabel();

  return (
    <div className="space-y-6">
      <PharmacyHeader title={t('pharmacy.title')} intro={t('pharmacy.intro')} addressesLink />

      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-ink-muted"
            aria-hidden
          />
          <Input
            type="search"
            className="pl-12"
            aria-label={t('pharmacy.searchPlaceholder')}
            placeholder={t('pharmacy.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Input
            aria-label={t('pharmacy.cityLabel')}
            placeholder={t('pharmacy.cityLabel')}
            className="min-w-0 sm:w-44"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              setCoords(undefined);
            }}
          />
          <Button
            type="button"
            variant={coords ? 'primary' : 'outline'}
            loading={locating}
            aria-pressed={Boolean(coords)}
            onClick={() => (coords ? setCoords(undefined) : locate())}
          >
            <LocateFixed className="size-5" aria-hidden />
            {t('pharmacy.nearMe')}
          </Button>
        </div>
      </div>
      <label className="flex min-h-tap items-center gap-3 text-sm text-ink">
        <input
          type="checkbox"
          className="size-5 accent-brand-600"
          checked={openOnly}
          onChange={(e) => setOpenOnly(e.target.checked)}
        />
        {t('pharmacy.openOnly')}
      </label>

      {firstShop && !q && (
        <section aria-labelledby="pharmacy-categories">
          <h2 id="pharmacy-categories" className="mb-3 text-lg font-semibold text-ink">
            {t('pharmacy.categoriesTitle')}
          </h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PHARMACY_DEFAULT_CATEGORIES.map((name) => (
              <li key={name}>
                <Link
                  href={`/pharmacy/${firstShop.slug}?category=${slugOf(name)}`}
                  className="neu-raised flex min-h-tap items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold text-ink hover:text-brand-700"
                >
                  <Pill className="size-5 shrink-0 text-brand-600" aria-hidden />
                  {categoryLabel(name)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="pharmacy-shops">
        <h2 id="pharmacy-shops" className="mb-3 text-lg font-semibold text-ink">
          {t('pharmacy.nearbyTitle')}
        </h2>
        {shops.isPending ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-32 w-full rounded-3xl" />
            <Skeleton className="h-32 w-full rounded-3xl" />
          </div>
        ) : shops.isError ? (
          <LoadError error={shops.error} onRetry={() => void shops.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Store}
            title={t('pharmacy.noShops')}
            description={t('pharmacy.noShopsHint')}
          />
        ) : (
          <>
            <ul className="grid gap-4 sm:grid-cols-2">
              {items.map((shop) => (
                <ShopListItem key={shop.id} shop={shop} locale={locale} />
              ))}
            </ul>
            {shops.hasNextPage && (
              <div className="mt-4 text-center">
                <Button
                  variant="outline"
                  loading={shops.isFetchingNextPage}
                  onClick={() => void shops.fetchNextPage()}
                >
                  {t('pharmacy.shop.loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <p className="text-xs text-ink-muted">{t('pharmacy.product.disclaimer')}</p>
    </div>
  );
}

function ShopListItem({ shop, locale }: { shop: PharmacyShopCard; locale: string }) {
  const { t } = useI18n();
  const money = useMoney();
  const opens = shop.opensAt
    ? new Date(shop.opensAt).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';
  const delivery = !shop.deliveryEnabled
    ? t('pharmacy.pickupOnly')
    : shop.freeDeliveryAbovePaise !== null
      ? t('pharmacy.freeDeliveryAbove', { amount: money(shop.freeDeliveryAbovePaise) })
      : t('pharmacy.deliveryFee', { amount: money(shop.deliveryFeePaise) });

  return (
    <li className="neu-card relative flex flex-col gap-3 rounded-3xl p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-ink">
            <Link
              href={`/pharmacy/${shop.slug}`}
              className="after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              {shop.name}
            </Link>
          </h3>
          <p className="text-sm text-ink-muted">
            {[shop.area, shop.city].filter(Boolean).join(', ')}
            {shop.distanceKm !== null
              ? ` · ${t('pharmacy.distance', { km: shop.distanceKm })}`
              : ''}
          </p>
        </div>
        {shop.open ? (
          <Badge tone="success">{t('pharmacy.openNow', { time: shop.closesAt ?? '' })}</Badge>
        ) : (
          <Badge tone="neutral">{t('pharmacy.closed')}</Badge>
        )}
      </div>
      {!shop.open && opens && (
        <p className="text-sm text-ink-muted">{t('pharmacy.opensAt', { when: opens })}</p>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted">
        <li>{delivery}</li>
        {shop.deliveryEnabled && shop.minOrderPaise > 0 && (
          <li>{t('pharmacy.minOrder', { amount: money(shop.minOrderPaise) })}</li>
        )}
        {shop.deliveryEnabled && <li>{t('pharmacy.eta', { minutes: shop.etaMinutes })}</li>}
        {shop.pickupEnabled && shop.deliveryEnabled && <li>{t('pharmacy.pickupAvailable')}</li>}
      </ul>
      {shop.deliversToYou !== null && (
        <p
          className={
            shop.deliversToYou ? 'text-sm font-medium text-success' : 'text-sm text-ink-muted'
          }
        >
          {shop.deliversToYou ? t('pharmacy.deliversToYou') : t('pharmacy.notDeliversToYou')}
        </p>
      )}
    </li>
  );
}
