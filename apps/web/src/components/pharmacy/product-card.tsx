'use client';

import type { PharmacyProductCard } from '@doqto/shared';
import { Pill } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/provider';
import { useMoney } from './pharmacy-shared';

/**
 * One product in a grid. A prescription item shows the notice and has no add button (ADR 0011);
 * an out-of-stock item has a disabled button. The server checks both again on add.
 */
export function ProductCard({
  product,
  onAdd,
  adding,
}: {
  product: PharmacyProductCard;
  onAdd: (productId: string) => void;
  adding?: boolean;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const detail = [product.brand, product.strength, product.packSize].filter(Boolean).join(' · ');
  const out = product.stockStatus === 'out';

  return (
    <li className="neu-card flex flex-col gap-3 rounded-3xl p-4">
      <Link
        href={`/pharmacy/products/${product.id}`}
        className="flex min-w-0 flex-1 gap-3 rounded-2xl focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"
        >
          <Pill className="size-7" />
        </span>
        <span className="min-w-0">
          <span className="block font-semibold leading-snug text-ink">{product.name}</span>
          {detail && <span className="block text-sm text-ink-muted">{detail}</span>}
        </span>
      </Link>

      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-lg font-bold text-ink">{money(product.pricePaise)}</span>
        {product.discountPercent > 0 && (
          <>
            <span className="text-sm text-ink-muted line-through">
              {t('pharmacy.product.mrp', { amount: money(product.mrpPaise) })}
            </span>
            <Badge tone="success">
              {t('pharmacy.product.discount', { percent: product.discountPercent })}
            </Badge>
          </>
        )}
      </div>

      {product.prescriptionRequired ? (
        <p
          role="note"
          className="rounded-2xl bg-warning-bg px-3 py-2 text-sm font-medium text-warning"
        >
          {t('pharmacy.product.rxNotice')}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {out ? (
            <Badge tone="danger">{t('pharmacy.product.outOfStock')}</Badge>
          ) : product.stockStatus === 'low' ? (
            <Badge tone="warning">{t('pharmacy.product.lowStock')}</Badge>
          ) : (
            <Badge tone="success">{t('pharmacy.product.inStock')}</Badge>
          )}
          <Button
            type="button"
            disabled={!product.canAddToCart || out}
            loading={adding}
            aria-label={`${t('pharmacy.product.addToCart')}: ${product.name}`}
            onClick={() => onAdd(product.id)}
          >
            {t('pharmacy.product.addToCart')}
          </Button>
        </div>
      )}
    </li>
  );
}
