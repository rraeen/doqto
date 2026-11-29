'use client';

import type { PharmacyCartConflictDetails, PharmacyOrder } from '@doqto/shared';
import { RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { useI18n } from '@/i18n/provider';
import { cartConflictOf } from '@/lib/pharmacy';
import { useReorderPharmacyOrder, type ReorderResult } from '@/lib/pharmacy-reorder';
import { CancelAction, InvoiceAction, ReportProblemAction } from './order-panels';

/**
 * What the patient can do with an order: cancel (while allowed), report a problem, the invoice and
 * order again. The delivery code and the answer to "some items are unavailable" are in `OrderLiveInfo`.
 */
export function OrderActions({ order }: { order: PharmacyOrder }) {
  return (
    <div className="space-y-4">
      <CancelAction order={order} />
      <ReportProblemAction order={order} />
      <div className="flex flex-wrap gap-2">
        <InvoiceAction order={order} />
      </div>
      <ReorderAction order={order} />
    </div>
  );
}

function ReorderAction({ order }: { order: PharmacyOrder }) {
  const { t } = useI18n();
  const reorder = useReorderPharmacyOrder();
  const [result, setResult] = useState<ReorderResult>();
  const [failed, setFailed] = useState(false);
  const [replace, setReplace] = useState<PharmacyCartConflictDetails>();

  function run(replaceCart: boolean) {
    setFailed(false);
    reorder.mutate(
      { order, replace: replaceCart },
      {
        onSuccess: (r) => {
          setReplace(undefined);
          setResult(r);
        },
        onError: (err) => {
          const details = cartConflictOf(err);
          if (details?.reason === 'different_shop') setReplace(details);
          else {
            setReplace(undefined);
            setFailed(true);
          }
        },
      },
    );
  }

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        loading={reorder.isPending && !replace}
        onClick={() => run(false)}
      >
        <RotateCcw className="size-5" aria-hidden />
        {reorder.isPending ? t('pharmacy.order.orderAgainBusy') : t('pharmacy.order.orderAgain')}
      </Button>

      {failed && (
        <p role="alert" className="text-sm text-danger">
          {t('pharmacy.order.reorderFailed')}
        </p>
      )}

      {result && (
        <section role="status" className="neu-card space-y-2 rounded-3xl p-4 text-sm">
          {result.cart ? (
            <p className="font-semibold text-ink">
              {t('pharmacy.order.reorderAdded', { count: result.plan.add.length })}
            </p>
          ) : (
            <p className="font-semibold text-ink">{t('pharmacy.order.reorderNothing')}</p>
          )}
          {result.plan.reduced.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-ink-muted">
              {result.plan.reduced.map((r) => (
                <li key={r.productId}>
                  {t('pharmacy.order.reorderReduced', { name: r.name, to: r.to, from: r.from })}
                </li>
              ))}
            </ul>
          )}
          {result.plan.skipped.length > 0 && (
            <div>
              <p className="font-medium text-ink">{t('pharmacy.order.reorderSkippedTitle')}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-ink-muted">
                {result.plan.skipped.map((s) => (
                  <li key={s.productId}>
                    {s.name}: {t(`pharmacy.order.reorderSkip.${s.reason}`)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.cart && (
            <Link href="/pharmacy/cart" className={buttonVariants({ size: 'md' })}>
              {t('pharmacy.order.reorderViewCart')}
            </Link>
          )}
        </section>
      )}

      <ConfirmSheet
        open={Boolean(replace)}
        onOpenChange={(open) => !open && setReplace(undefined)}
        title={t('pharmacy.cart.replace.title')}
        description={
          replace
            ? t('pharmacy.cart.replace.body', {
                current: replace.currentShop?.name ?? '',
                requested: order.shop.name,
              })
            : undefined
        }
        confirmLabel={t('pharmacy.cart.replace.confirm')}
        cancelLabel={t('pharmacy.cart.replace.keep')}
        loading={reorder.isPending}
        onConfirm={() => run(true)}
      />
    </div>
  );
}
