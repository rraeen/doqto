'use client';

import { ENDPOINTS, LabVisibilitySchema } from '@doqto/shared';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/provider';
import { apiRequest } from '@/lib/api';
import { useLabUnit } from './lab-shared';

/** On every lab screen: what Doqto has taken off the public pages, and why (LB-23). */
export function LabHiddenNotice() {
  const t = useT();
  const { unitId } = useLabUnit();
  const seen = useQuery({
    queryKey: ['console', 'lab', 'visibility', unitId],
    queryFn: () =>
      apiRequest(ENDPOINTS.consoleLab.visibility(unitId!), { schema: LabVisibilitySchema }),
    enabled: Boolean(unitId),
  });
  const data = seen.data;
  if (!data || (!data.hidden && data.hiddenTests.length === 0)) return null;
  return (
    <div role="alert" className="mb-4 space-y-1 rounded-sm border border-danger p-3 text-sm">
      {data.hidden && (
        <p className="font-semibold text-danger">
          {t('lab.hiddenByDoqto.lab', { reason: data.hidden.reason })}
        </p>
      )}
      {data.hiddenTests.map((test) => (
        <p key={test.testId} className="text-ink">
          {t('lab.hiddenByDoqto.test', { name: test.name, reason: test.reason })}
        </p>
      ))}
      <p className="text-ink-muted">{t('lab.hiddenByDoqto.note')}</p>
    </div>
  );
}
