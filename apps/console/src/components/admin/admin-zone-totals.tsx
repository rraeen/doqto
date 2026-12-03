'use client';

import type { PlatformZoneTotalsRow } from '@doqto/shared';
import { Panel } from '@doqto/ui/panel';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/admin';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { listPlatformZoneTotals, platformZonesKey } from '@/lib/api/platform-reports';

/** Per-zone totals. Numbers and the zone name only: this panel has no link to an order (AN-02). */
export function AdminZoneTotals({ rows }: { rows?: PlatformZoneTotalsRow[] }) {
  const t = useT();
  const query = useQuery({
    queryKey: platformZonesKey,
    queryFn: listPlatformZoneTotals,
    enabled: rows === undefined,
  });
  const items = rows ?? query.data?.items;
  return (
    <Panel title={t('dashboard.zoneTitle')} className="mt-8">
      {rows === undefined && query.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : rows === undefined && query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : !items || items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('dashboard.totalsEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-ink-muted">
                <th className="py-2 pr-3 font-medium">{t('dashboard.zoneName')}</th>
                <th className="py-2 pr-3 font-medium">{t('dashboard.totalsOrders')}</th>
                <th className="py-2 pr-3 font-medium">{t('dashboard.totalsRevenue')}</th>
                <th className="py-2 pr-3 font-medium">{t('dashboard.totalsDelivery')}</th>
                <th className="py-2 font-medium">{t('dashboard.totalsApproval')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.zoneId} className="border-t border-line">
                  <td className="py-2 pr-3 text-ink">{row.zoneName || t('dashboard.noZone')}</td>
                  <td className="py-2 pr-3 tabular-nums text-ink">{row.orderCount}</td>
                  <td className="py-2 pr-3 tabular-nums text-ink">
                    {formatRupees(row.revenuePaise)}
                  </td>
                  <td className="py-2 pr-3 tabular-nums text-ink">
                    {row.averageDeliveryMinutes ?? t('dashboard.totalsNone')}
                  </td>
                  <td className="py-2 tabular-nums text-ink">
                    {row.averageApprovalMinutes ?? t('dashboard.totalsNone')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
