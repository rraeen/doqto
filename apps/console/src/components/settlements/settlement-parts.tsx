'use client';

import type { PharmacySettlement, PharmacySettlementLine } from '@doqto/shared';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import type { SettlementText } from './settlement-text';

export function StatusBadge({ status, t }: { status: 'pending' | 'paid'; t: SettlementText }) {
  return (
    <StatusChip tone={status === 'paid' ? 'success' : 'warning'}>
      {t(status === 'paid' ? 'statusPaid' : 'statusPending')}
    </StatusChip>
  );
}

/** The sums of one statement: sales, commission and refunds off, the net. Deductions show in red. */
export function Totals({ s, t }: { s: PharmacySettlement; t: SettlementText }) {
  const rows: [string, number, boolean][] = [
    [t('gross'), s.grossPaise, false],
    [t('commission'), -s.commissionPaise, false],
    [t('refunds'), -s.refundsPaise, false],
    [t('net'), s.netPaise, true],
  ];
  return (
    <Panel>
      <dl className="grid gap-2 text-sm">
        {rows.map(([label, paise, strong]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className={strong ? 'font-semibold text-ink' : 'text-ink-muted'}>{label}</dt>
            <dd
              className={strong ? 'font-semibold text-ink' : paise < 0 ? 'text-danger' : 'text-ink'}
            >
              {formatRupees(paise)}
            </dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-line pt-2 text-xs text-ink-muted">
          <dt>{t('deliveryFees')}</dt>
          <dd>{formatRupees(s.deliveryFeesPaise)}</dd>
        </div>
        {s.reference && (
          <div className="flex justify-between gap-4 text-xs text-ink-muted">
            <dt>{t('reference')}</dt>
            <dd>{s.reference}</dd>
          </div>
        )}
      </dl>
    </Panel>
  );
}

const TYPE_KEY = {
  sale: 'typeSale',
  delivery_fee: 'typeDelivery_fee',
  commission: 'typeCommission',
  refund: 'typeRefund',
} as const;

/** The entries on a statement: order number, what it is, the amount. Nothing about the patient. */
export function Lines({
  lines,
  t,
}: {
  lines: readonly PharmacySettlementLine[];
  t: SettlementText;
}) {
  return (
    <div className="mt-4 overflow-x-auto">
      <h2 className="mb-2 text-sm font-semibold text-ink">{t('lines')}</h2>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-ink-muted">
          <tr>
            <th className="py-1 pr-3">{t('colOrder')}</th>
            <th className="py-1 pr-3">{t('colType')}</th>
            <th className="py-1 pr-3 text-right">{t('colAmount')}</th>
            <th className="py-1">{t('colDate')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.orderNumber}-${l.type}-${i}`} className="border-t border-line">
              <td className="py-1 pr-3">{l.orderNumber}</td>
              <td className="py-1 pr-3">{t(TYPE_KEY[l.type])}</td>
              <td className={`py-1 pr-3 text-right ${l.amountPaise < 0 ? 'text-danger' : ''}`}>
                {formatRupees(l.amountPaise)}
              </td>
              <td className="py-1">{l.at.slice(0, 10)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Saves CSV text as a file in the browser. */
export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
