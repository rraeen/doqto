'use client';

import type { PharmacyBill } from '@doqto/shared';
import { useI18n } from '@/i18n/provider';
import { useMoney } from './pharmacy-shared';

/** The bill exactly as the server worked it out. Nothing here adds anything up. */
export function BillSummary({
  bill,
  totalLabel,
}: {
  bill: PharmacyBill;
  /** The last line's label: "Total to pay" at checkout, "Total" on a placed order. */
  totalLabel?: string;
}) {
  const { t } = useI18n();
  const money = useMoney();
  return (
    <div className="space-y-2 text-sm">
      <Row label={t('pharmacy.cart.items')} value={money(bill.itemsPaise)} />
      <Row
        label={t('pharmacy.cart.delivery')}
        value={bill.deliveryFeePaise === 0 ? t('pharmacy.cart.free') : money(bill.deliveryFeePaise)}
      />
      <p className="text-ink-muted">
        {t('pharmacy.cart.gstIncluded', { amount: money(bill.gstIncludedPaise) })}
      </p>
      {bill.mrpTotalPaise > bill.itemsPaise && (
        <p className="font-medium text-success">
          {t('pharmacy.cart.youSave', { amount: money(bill.mrpTotalPaise - bill.itemsPaise) })}
        </p>
      )}
      <div className="flex items-baseline justify-between border-t border-line pt-2 text-base font-bold text-ink">
        <span>{totalLabel ?? t('pharmacy.checkout.total')}</span>
        <span data-testid="bill-total">{money(bill.totalPaise)}</span>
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
