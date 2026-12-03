'use client';

import type { LabProblemKind } from '@doqto/shared';
import { useState } from 'react';
import { SupportContactLinks } from '@/components/help/support-contact';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { useLabProblems, useReportLabProblem } from '@/lib/lab-problems';

// Written out so zod and the shared package stay out of the first load.
const KINDS = ['late_sample', 'wrong_report', 'poor_service'] as const satisfies readonly LabProblemKind[];

/** For a completed or expired booking (LB-22): report a problem, and see how earlier ones ended. */
export function LabProblemSection({ id }: { id: string }) {
  const { t } = useI18n();
  const q = useLabProblems(id);
  const report = useReportLabProblem(id);
  const [kind, setKind] = useState<LabProblemKind>();
  if (!q.data) return null;
  const { items, reportUntil } = q.data;
  const open = new Set(items.filter((p) => p.status === 'open').map((p) => p.kind));
  const offered = reportUntil ? KINDS.filter((k) => !open.has(k)) : [];
  const chosen = kind && offered.includes(kind) ? kind : undefined;

  return (
    <section className="neu-card space-y-3 rounded-3xl p-5" aria-labelledby="lab-problem-title">
      <h2 id="lab-problem-title" className="text-base font-bold text-ink">
        {t('labs.problemTitle')}
      </h2>
      {items.length > 0 && (
        <ul className="divide-y divide-line">
          {items.map((p) => (
            <li key={p.id} className="space-y-1 py-2 text-sm">
              <p className="flex justify-between gap-3">
                <span className="font-medium text-ink">{t(`labs.problemKind_${p.kind}`)}</span>
                <span className="text-ink-muted">{t(`labs.problemStatus_${p.status}`)}</span>
              </p>
              {p.resolutionNote && <p className="text-ink-muted">{p.resolutionNote}</p>}
            </li>
          ))}
        </ul>
      )}
      <SupportContactLinks />
      {!reportUntil && <p className="text-sm text-ink-muted">{t('labs.problemOver')}</p>}
      {offered.length > 0 && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!chosen) return;
            report.mutate(
              { kind: chosen },
              {
                onSuccess: () => {
                  setKind(undefined);
                  toast.success(t('labs.problemSent'));
                },
                onError: () => toast.error(t('labs.problemFailed')),
              },
            );
          }}
        >
          <fieldset className="space-y-1">
            <legend className="text-sm text-ink-muted">{t('labs.problemIntro')}</legend>
            {offered.map((k) => (
              <label
                key={k}
                className="flex min-h-tap cursor-pointer items-center gap-3 text-sm text-ink"
              >
                <input
                  type="radio"
                  name="lab-problem-kind"
                  className="size-5 accent-brand-600"
                  checked={chosen === k}
                  onChange={() => setKind(k)}
                />
                {t(`labs.problemKind_${k}`)}
              </label>
            ))}
          </fieldset>
          <Button
            type="submit"
            variant="outline"
            className="w-full"
            disabled={!chosen}
            loading={report.isPending}
          >
            {t('labs.problemSubmit')}
          </Button>
        </form>
      )}
    </section>
  );
}
