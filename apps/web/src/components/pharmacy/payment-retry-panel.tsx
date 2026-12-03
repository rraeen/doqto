'use client';

import { PHARMACY_PAYMENT_WINDOW_MINUTES, type PharmacyOrder } from '@doqto/shared';
import { CreditCard } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import {
  usePayPharmacyOrder,
  useRetryPharmacyPayment,
  type PayResult,
} from '@/lib/pharmacy-checkout';
import { useMe } from '@/lib/session';

/**
 * An order that is still waiting for payment: says so, and lets the patient pay again inside the
 * payment window (`pay/retry` gives the open gateway order, or a new one after a failure). Used on
 * the checkout screen after a payment that did not finish, and on the order page.
 */
export function PaymentRetryPanel({
  order,
  reason,
  showViewOrder = false,
  onPaid,
}: {
  order: PharmacyOrder;
  /** How the last attempt ended, when it just did. */
  reason?: Exclude<PayResult['kind'], 'paid'> | null;
  showViewOrder?: boolean;
  onPaid: (order: PharmacyOrder) => void;
}) {
  const { t } = useI18n();
  const me = useMe();
  const retry = useRetryPharmacyPayment();
  const pay = usePayPharmacyOrder();
  const [over, setOver] = useState(false);
  const [message, setMessage] = useState<string | null>(
    reason === 'failed'
      ? t('pharmacy.checkout.payFailed')
      : reason === 'unavailable'
        ? t('pharmacy.checkout.payUnavailable')
        : null,
  );
  const busy = retry.isPending || pay.isPending;

  async function tryAgain() {
    if (busy) return;
    setMessage(null);
    try {
      const response = await retry.mutateAsync(order.id);
      const result = await pay.mutateAsync({
        response,
        patientName: me.data?.name ?? '',
        patientPhone: me.data?.phone ?? '',
      });
      if (result.kind === 'paid') onPaid(result.order);
      else if (result.kind === 'failed') setMessage(t('pharmacy.checkout.payFailed'));
      else if (result.kind === 'unavailable') setMessage(t('pharmacy.checkout.payUnavailable'));
    } catch (err) {
      if (isApiError(err, 'CONFLICT')) setOver(true);
      else setMessage(t('pharmacy.checkout.network'));
    }
  }

  if (over) {
    return (
      <div role="alert" className="neu-card space-y-3 rounded-3xl p-5">
        <p className="text-sm text-danger">{t('pharmacy.checkout.retryOver')}</p>
        <Link href="/pharmacy/cart" className={buttonVariants({ variant: 'outline' })}>
          {t('pharmacy.checkout.fixCart')}
        </Link>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="pay-not-done"
      className="neu-card space-y-3 rounded-3xl border border-warning/40 p-5"
    >
      <h2 id="pay-not-done" className="flex items-center gap-2 text-lg font-semibold text-ink">
        <CreditCard className="size-5 text-warning" aria-hidden />
        {t('pharmacy.checkout.payNotDoneTitle')}
      </h2>
      <p className="text-sm text-ink-muted">
        {t('pharmacy.checkout.payNotDoneBody', {
          minutes: order.payment.windowMinutes ?? PHARMACY_PAYMENT_WINDOW_MINUTES,
        })}
      </p>
      {message && (
        <p role="alert" className="text-sm font-medium text-danger">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" loading={busy} onClick={() => void tryAgain()}>
          {t('pharmacy.checkout.retryPay')}
        </Button>
        {showViewOrder && (
          <Link
            href={`/pharmacy/orders/${order.id}`}
            className={buttonVariants({ variant: 'outline' })}
          >
            {t('pharmacy.checkout.viewOrder')}
          </Link>
        )}
      </div>
    </section>
  );
}
