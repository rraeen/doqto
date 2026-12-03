'use client';

import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/provider';
import { getLabProblems, labProblemsKey } from '@/lib/lab-problems-api';

/** Problems patients reported on this lab's bookings, with the outcome (LB-22). Hidden when none. */
export function LabProblemsPanel({ unitId }: { unitId: string }) {
  const t = useT();
  const q = useQuery({
    queryKey: labProblemsKey(unitId),
    queryFn: () => getLabProblems(unitId),
    refetchInterval: 60_000,
  });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Panel className="mt-4" title={t('lab.problems.title')}>
      <ul className="divide-y divide-line">
        {items.map((p) => (
          <li key={p.id} className="space-y-1 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-ink-muted">{p.bookingCode}</span>
              <span className="font-medium text-ink">{t(`lab.problems.kind.${p.kind}`)}</span>
              <StatusChip tone={p.status === 'open' ? 'warning' : 'neutral'}>
                {t(`lab.problems.status.${p.status}`)}
              </StatusChip>
              <time className="ml-auto text-xs text-ink-muted" dateTime={p.openedAt}>
                {new Date(p.openedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
              </time>
            </div>
            {p.resolutionNote && <p className="text-ink-muted">{p.resolutionNote}</p>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
