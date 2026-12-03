'use client';

import type { LabSettlement } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/provider';
import {
  getOwnLabSettlement,
  getOwnLabSettlements,
  ownLabSettlementsKey,
} from '@/lib/lab-settlements-api';
import { rupees, useLabUnit } from './lab-shared';

/**
 * The lab owner's payouts from Doqto (LB-37): online payments less commission, paid once the report
 * is ready. Read only. Pay-at-lab money is the lab's already and the partner fee is separate.
 */
export function LabSettlementsPanel() {
  const t = useT();
  const { unitId, unit } = useLabUnit();
  const owner = unit?.role === 'owner';
  const q = useQuery({
    queryKey: ownLabSettlementsKey(unitId ?? ''),
    queryFn: () => getOwnLabSettlements(unitId!),
    enabled: Boolean(unitId) && owner,
  });
  if (!unitId || !owner) return null;

  return (
    <Panel className="mt-4" title={t('lab.settlements.title')} description={t('lab.settlements.intro')}>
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
          <p className="text-ink-muted">
            {t('lab.settlements.commission', { percent: q.data.commissionPercent })}
          </p>
          <p className="tabular-nums text-ink">
            {t('lab.settlements.payableNow', { amount: rupees(q.data.payableNowPaise) })} ·{' '}
            {t('lab.settlements.awaiting', { amount: rupees(q.data.awaitingPaise) })}
          </p>
          {q.data.items.length === 0 ? (
            <p className="text-ink-muted">{t('lab.settlements.empty')}</p>
          ) : (
            <ul className="divide-y divide-line rounded-sm border border-line">
              {q.data.items.map((s) => (
                <Statement key={s.id} unitId={unitId} row={s} />
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}

function Statement({ unitId, row }: { unitId: string; row: LabSettlement }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: [...ownLabSettlementsKey(unitId), row.id],
    queryFn: () => getOwnLabSettlement(unitId, row.id),
    enabled: open,
  });
  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink">{row.number}</span>
        <StatusChip tone={row.status === 'paid' ? 'success' : 'warning'}>
          {row.status === 'paid' ? t('lab.settlements.statusPaid') : t('lab.settlements.statusPending')}
        </StatusChip>
        {row.reference && (
          <span className="text-ink-muted">{t('lab.settlements.reference', { reference: row.reference })}</span>
        )}
      </div>
      <p className="tabular-nums text-ink-muted">
        {t('lab.settlements.period', { from: row.periodFrom, to: row.periodTo })} ·{' '}
        {t('lab.settlements.bookings', { count: row.bookingCount })} ·{' '}
        {t('lab.settlements.gross', { amount: rupees(row.grossPaise) })} ·{' '}
        {t('lab.settlements.commissionAmount', { amount: rupees(row.commissionPaise) })} ·{' '}
        {t('lab.settlements.refunds', { amount: rupees(row.refundsPaise) })} ·{' '}
        <strong className="text-ink">{t('lab.settlements.net', { amount: rupees(row.netPaise) })}</strong>
      </p>
      <Button type="button" variant="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('lab.settlements.hide') : t('lab.settlements.show')}
      </Button>
      {open && detail.isPending && (
        <p role="status" className="text-ink-muted">
          {t('common.loading')}
        </p>
      )}
      {open && detail.isError && (
        <p role="alert" className="text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      {open && detail.data && (
        <ul className="space-y-1">
          {detail.data.lines.map((l) => (
            <li key={`${l.bookingCode}-${l.type}-${l.at}`} className="flex flex-wrap gap-2 tabular-nums">
              <span className="font-medium text-ink">{l.bookingCode}</span>
              <span>{l.type === 'payment' ? t('lab.settlements.linePayment') : t('lab.settlements.lineRefund')}</span>
              <span>{rupees(l.amountPaise)}</span>
              <span className="text-ink-muted">
                {t('lab.settlements.commissionAmount', { amount: rupees(l.commissionPaise) })}
              </span>
              <span className="text-ink">{t('lab.settlements.net', { amount: rupees(l.labPaise) })}</span>
              <span className="text-ink-muted">{l.at.slice(0, 10)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
