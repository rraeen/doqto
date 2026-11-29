'use client';

import type { PharmacyCartConflictDetails } from '@doqto/shared';
import { MapPin, PackageSearch, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import { cartConflictOf, useAddPharmacyCartItem, usePharmacyCartCount } from '@/lib/pharmacy';
import { useMe } from '@/lib/session';

/**
 * Rupees in the person's language. Amounts with paise always show two decimals ("₹25.20", not
 * "₹25.2"), so prices line up and read as money.
 */
export function formatPharmacyMoney(paise: number, locale: string): string {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function useMoney() {
  const { locale } = useI18n();
  return (paise: number) => formatPharmacyMoney(paise, locale);
}

/** The default categories every shop starts with, by the key of their translated name. */
const CATEGORY_KEYS = {
  'pain-relief': 'painRelief',
  'cold-and-cough': 'coldAndCough',
  vitamins: 'vitamins',
  'diabetes-care': 'diabetesCare',
  'baby-care': 'babyCare',
  'personal-care': 'personalCare',
  devices: 'devices',
  ayurveda: 'ayurveda',
} as const;

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** A category's name in the person's language when it is one of the defaults; the shop's own name otherwise. */
export function useCategoryLabel() {
  const { t } = useI18n();
  return (name: string): string => {
    const key = CATEGORY_KEYS[slugOf(name) as keyof typeof CATEGORY_KEYS];
    return key ? t(`pharmacy.categoryNames.${key}`) : name;
  };
}

/** Page title with the cart link and its item count (the badge is read to screen readers too). */
export function PharmacyHeader({
  title,
  intro,
  back,
  addressesLink = false,
}: {
  title: ReactNode;
  intro?: ReactNode;
  back?: ReactNode;
  /** Show the link to the saved delivery addresses (home and cart). */
  addressesLink?: boolean;
}) {
  const { t } = useI18n();
  const me = useMe();
  const count = usePharmacyCartCount(Boolean(me.data));
  return (
    <div className="mb-5 space-y-2">
      {back}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
          {intro && <p className="mt-1 text-sm text-ink-muted">{intro}</p>}
          {addressesLink && (
            <div className="flex flex-wrap gap-x-4">
              <Link
                href="/pharmacy/orders"
                className="mt-1 inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
              >
                <PackageSearch className="size-4" aria-hidden />
                {t('pharmacy.order.myOrders')}
              </Link>
              <Link
                href="/pharmacy/addresses"
                className="mt-1 inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
              >
                <MapPin className="size-4" aria-hidden />
                {t('pharmacy.addresses.link')}
              </Link>
            </div>
          )}
        </div>
        <Link
          href="/pharmacy/cart"
          aria-label={count > 0 ? t('pharmacy.cart.badge', { count }) : t('pharmacy.viewCart')}
          className="neu-raised relative inline-flex h-tap shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink"
        >
          <ShoppingCart className="size-5" aria-hidden />
          <span>{t('pharmacy.viewCart')}</span>
          {count > 0 && (
            <span
              data-testid="cart-count"
              className="inline-flex min-w-6 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white"
            >
              {count}
            </span>
          )}
        </Link>
      </div>
    </div>
  );
}

/**
 * Adding to the cart for a product card or page. Handles signed-out visitors (to sign in), the
 * "replace your cart?" question for a second shop, and the other cart refusals. Render `prompt`
 * once in the screen.
 */
export function useCartAdder() {
  const { t } = useI18n();
  const router = useRouter();
  const me = useMe();
  const add = useAddPharmacyCartItem();
  const [pendingId, setPendingId] = useState<string>();
  const [replace, setReplace] = useState<{
    productId: string;
    qty: number;
    details: PharmacyCartConflictDetails;
  }>();

  const explain = (details: PharmacyCartConflictDetails | null): string => {
    switch (details?.reason) {
      case 'prescription_required':
        return t('pharmacy.cart.conflict.prescription_required');
      case 'not_enough_stock':
        return t('pharmacy.cart.conflict.not_enough_stock', { count: details.availableQty ?? 0 });
      case 'unavailable':
        return t('pharmacy.cart.conflict.unavailable');
      case 'shop_unavailable':
        return t('pharmacy.cart.conflict.shop_unavailable');
      default:
        return t('pharmacy.cart.changeError');
    }
  };

  function send(productId: string, qty: number, replaceCart: boolean) {
    setPendingId(productId);
    add.mutate(
      { productId, qty, replace: replaceCart },
      {
        onSuccess: () => {
          setReplace(undefined);
          toast(t('pharmacy.addedToast'));
        },
        onError: (err) => {
          const details = cartConflictOf(err);
          if (details?.reason === 'different_shop') {
            setReplace({ productId, qty, details });
          } else if (isApiError(err, 'UNAUTHENTICATED')) {
            router.push('/login?next=' + encodeURIComponent('/pharmacy'));
          } else {
            setReplace(undefined);
            toast(explain(details));
          }
        },
        onSettled: () => setPendingId(undefined),
      },
    );
  }

  const prompt = (
    <ConfirmSheet
      open={Boolean(replace)}
      onOpenChange={(open) => !open && setReplace(undefined)}
      title={t('pharmacy.cart.replace.title')}
      description={
        replace
          ? t('pharmacy.cart.replace.body', {
              current: replace.details.currentShop?.name ?? '',
              requested: replace.details.requestedShop?.name ?? '',
            })
          : undefined
      }
      confirmLabel={t('pharmacy.cart.replace.confirm')}
      cancelLabel={t('pharmacy.cart.replace.keep')}
      loading={add.isPending}
      onConfirm={() => replace && send(replace.productId, replace.qty, true)}
    />
  );

  return {
    /** Adds one (or `qty`) of a product. A signed-out visitor is sent to sign in first. */
    add: (productId: string, qty = 1) => {
      if (me.isSuccess && !me.data) {
        router.push('/login?next=' + encodeURIComponent('/pharmacy'));
        return;
      }
      send(productId, qty, false);
    },
    pendingId,
    prompt,
  };
}
