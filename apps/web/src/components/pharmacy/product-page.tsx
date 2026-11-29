'use client';

import { ArrowLeft, Pill } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { usePharmacyProduct } from '@/lib/pharmacy';
import { PharmacyHeader, useCartAdder, useMoney } from './pharmacy-shared';
import { ProductGallery } from './product-image';

/** One product: price against MRP, availability, and the add button. Rx items cannot be added. */
export function ProductPage({ id }: { id: string }) {
  const { t } = useI18n();
  const money = useMoney();
  const product = usePharmacyProduct(id);
  const adder = useCartAdder();

  if (product.isPending) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-48 w-full rounded-3xl" />
      </div>
    );
  }
  if (product.isError)
    return <LoadError error={product.error} onRetry={() => void product.refetch()} />;
  const p = product.data;
  if (!p) {
    return (
      <EmptyState
        icon={Pill}
        title={t('pharmacy.product.notFound')}
        action={
          <Link href="/pharmacy" className="font-medium text-brand-700">
            {t('pharmacy.shop.backToList')}
          </Link>
        }
      />
    );
  }
  const out = p.stockStatus === 'out';

  return (
    <div className="space-y-5">
      <PharmacyHeader
        title={p.name}
        back={
          <Link
            href={`/pharmacy/${p.shop.slug}`}
            className="inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
          >
            <ArrowLeft className="size-4" aria-hidden />
            {p.shop.name}
          </Link>
        }
      />
      <div className="neu-card space-y-3 rounded-3xl p-5">
        <ProductGallery
          images={p.images.length > 0 ? p.images : p.imageUrl ? [p.imageUrl] : []}
          name={p.name}
          label={(n, total) => t('pharmacy.product.imageN', { n, total })}
        />
        <div className="flex items-center gap-4">
          <div className="min-w-0 text-sm text-ink-muted">
            {p.brand && <p>{p.brand}</p>}
            {p.generic && <p>{t('pharmacy.product.generic', { name: p.generic })}</p>}
            {p.strength && <p>{t('pharmacy.product.strength', { value: p.strength })}</p>}
            {p.packSize && <p>{t('pharmacy.product.packSize', { size: p.packSize })}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-bold text-ink">{money(p.pricePaise)}</span>
          {p.discountPercent > 0 && (
            <>
              <span className="text-sm text-ink-muted line-through">
                {t('pharmacy.product.mrp', { amount: money(p.mrpPaise) })}
              </span>
              <Badge tone="success">
                {t('pharmacy.product.discount', { percent: p.discountPercent })}
              </Badge>
            </>
          )}
        </div>
        <p className="text-xs text-ink-muted">{t('pharmacy.product.gstIncluded')}</p>
        <p className="text-sm text-ink-muted">
          {t('pharmacy.product.soldBy', { shop: p.shop.name })}
        </p>

        {p.prescriptionRequired ? (
          <div role="note" className="space-y-1 rounded-2xl bg-warning-bg px-4 py-3 text-warning">
            <p className="font-semibold">{t('pharmacy.product.rxNotice')}</p>
            <p className="text-sm">{t('pharmacy.product.rxExplain')}</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {out ? (
              <Badge tone="danger">{t('pharmacy.product.outOfStock')}</Badge>
            ) : p.stockStatus === 'low' ? (
              <Badge tone="warning">{t('pharmacy.product.lowStock')}</Badge>
            ) : (
              <Badge tone="success">{t('pharmacy.product.inStock')}</Badge>
            )}
            {!out && p.maxQuantity > 0 && (
              <p className="text-sm text-ink-muted">
                {t('pharmacy.product.maxQuantity', { count: p.maxQuantity })}
              </p>
            )}
            <Button
              type="button"
              disabled={!p.canAddToCart || out}
              loading={adder.pendingId === p.id}
              onClick={() => adder.add(p.id)}
            >
              {t('pharmacy.product.addToCart')}
            </Button>
          </div>
        )}
      </div>

      {p.description && (
        <section aria-labelledby="product-about" className="space-y-1">
          <h2 id="product-about" className="font-semibold text-ink">
            {t('pharmacy.product.description')}
          </h2>
          <p className="text-sm text-ink-muted">{p.description}</p>
        </section>
      )}
      <p className="text-xs text-ink-muted">{t('pharmacy.product.disclaimer')}</p>
      {adder.prompt}
    </div>
  );
}
