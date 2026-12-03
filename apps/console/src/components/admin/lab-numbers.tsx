'use client';

import type { LabNumbers, LabNumbersZoneRow } from '@doqto/shared';
import { EmptyState } from '@doqto/ui/empty-state';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/i18n/admin';
import { adminLabNumbersKey, getLabNumbers } from '@/lib/api/admin-lab-numbers';

type Row = Omit<LabNumbersZoneRow, 'zoneId' | 'zoneName'> & { key: string; names: string[] };

function NumbersTable({ title, heads, rows }: { title: string; heads: string[]; rows: Row[] }) {
  const t = useT();
  const none = t('labNumbers.none');
  const cell = (value: ReactNode) => <td className="py-2 pr-3 tabular-nums text-ink">{value}</td>;
  return (
    <Panel title={title} className="mt-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={title}>
          <thead>
            <tr className="text-left text-ink-muted">
              {[
                ...heads,
                t('labNumbers.bookings'),
                t('labNumbers.answer'),
                t('labNumbers.expired'),
              ].map((head) => (
                <th key={head} className="py-2 pr-3 font-medium">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-line">
                {row.names.map((name, i) => (
                  <td key={i} className="py-2 pr-3 text-ink">
                    {name}
                  </td>
                ))}
                {cell(row.bookingCount)}
                {cell(row.averageAnswerMinutes ?? none)}
                {cell(
                  row.expiredPercent === null ? none : `${row.expiredPercent}% (${row.expiredCount})`,
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** Which labs are working well (LB-24). Numbers and lab and zone names only. */
export function LabNumbersScreen({ load = getLabNumbers }: { load?: () => Promise<LabNumbers> }) {
  const t = useT();
  const query = useQuery({ queryKey: adminLabNumbersKey, queryFn: () => load() });
  const zoneName = (name: string) => name || t('labNumbers.noZone');

  return (
    <>
      <PageHeader title={t('areas.labNumbers.title')} description={t('labNumbers.intro')} />
      {query.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : query.data.labs.length === 0 ? (
        <EmptyState icon={FlaskConical} title={t('labNumbers.empty')} />
      ) : (
        <>
          <NumbersTable
            title={t('labNumbers.byLab')}
            heads={[t('labNumbers.lab'), t('labNumbers.zone')]}
            rows={query.data.labs.map((l) => ({
              ...l,
              key: l.unitId,
              names: [l.labName, zoneName(l.zoneName)],
            }))}
          />
          <NumbersTable
            title={t('labNumbers.byZone')}
            heads={[t('labNumbers.zone')]}
            rows={query.data.zones.map((z) => ({
              ...z,
              key: z.zoneId,
              names: [zoneName(z.zoneName)],
            }))}
          />
        </>
      )}
    </>
  );
}
