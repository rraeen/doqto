'use client';

import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/provider';
import { getOwnLabFee, ownLabFeeKey } from '@/lib/lab-fees-api';
import { rupees, useLabUnit } from './lab-shared';

/** The lab owner's own Doqto partner fee, month by month (LB-33). Read only. */
export function LabFeePanel() {
  const t = useT();
  const { unitId, unit } = useLabUnit();
  const owner = unit?.role === 'owner';
  const q = useQuery({
    queryKey: ownLabFeeKey(unitId ?? ''),
    queryFn: () => getOwnLabFee(unitId!),
    enabled: Boolean(unitId) && owner,
  });
  if (!unitId || !owner) return null;

  return (
    <Panel className="mt-4" title={t('lab.fee.title')} description={t('lab.fee.intro')}>
      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-ink">
            {q.data.fee
              ? t('lab.fee.monthly', {
                  amount: rupees(q.data.fee.amountPaise),
                  month: q.data.fee.startMonth,
                })
              : t('lab.fee.notSet')}
          </p>
          {q.data.overdueMonths > 0 && (
            <p role="alert" className="text-danger">
              {t('lab.fee.overdue', {
                months: q.data.overdueMonths,
                amount: rupees(q.data.overduePaise),
              })}
            </p>
          )}
          {q.data.months.length > 0 && (
            <ul className="divide-y divide-line rounded-sm border border-line">
              {q.data.months.map((m) => (
                <li key={m.month} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="font-medium text-ink">{m.month}</span>
                  <span className="tabular-nums text-ink">{rupees(m.amountPaise)}</span>
                  <StatusChip
                    tone={m.status === 'paid' ? 'success' : m.overdue ? 'danger' : 'warning'}
                  >
                    {m.status === 'paid'
                      ? t('lab.fee.statusPaid')
                      : m.overdue
                        ? t('lab.fee.statusOverdue')
                        : t('lab.fee.statusDue')}
                  </StatusChip>
                  {m.reference && (
                    <span className="text-ink-muted">
                      {t('lab.fee.reference', { reference: m.reference })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}
