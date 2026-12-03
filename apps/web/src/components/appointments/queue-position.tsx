'use client';

import { Info } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n/provider';
import type { AppointmentCardData } from '@/lib/appointments-view';
import {
  describePosition,
  isLiveVisit,
  useAppointmentPosition,
  type PositionView,
} from '@/lib/live-status';
import { useNow } from '@/lib/use-now';

/**
 * The patient's real place in today's queue, or `null`. Only visits that came from the API, are
 * open and are today ask for it: sample and demo visits have no queue, so they show nothing
 * rather than an invented number.
 */
export function useVisitPosition(a: AppointmentCardData): PositionView | null {
  const now = useNow();
  const enabled = Boolean(a.api) && isLiveVisit(a.status, a.start, now);
  const q = useAppointmentPosition(a.id, enabled);
  return enabled && q.data ? describePosition(q.data) : null;
}

/** A short badge for the home screen's next-visit card. */
export function QueueBadge({ visit }: { visit: AppointmentCardData }) {
  const { t } = useI18n();
  const v = useVisitPosition(visit);
  if (!v) return null;
  const text =
    v.kind === 'yourTurn'
      ? t('queue.yourTurn')
      : v.kind === 'next'
        ? t('queue.next')
        : v.kind === 'ahead' && v.ahead !== null
          ? t('queue.badgeAhead', { count: v.ahead })
          : null;
  if (!text) return null;
  return (
    <Badge tone="brand" className="bg-brand-600 px-3 py-1 text-xs font-semibold text-white ring-0">
      {v.token !== null && `${t('queue.badgeToken', { token: v.token })} · `}
      {text}
    </Badge>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="neu-inset rounded-2xl px-3 py-3 text-center">
      <p className="text-2xs font-bold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{value}</p>
    </div>
  );
}

/** The fuller panel on the appointment page. */
export function QueuePanel({ visit }: { visit: AppointmentCardData }) {
  const { t } = useI18n();
  const v = useVisitPosition(visit);
  if (!v || v.kind === 'none') return null;

  if (v.kind === 'preQueue') {
    return (
      <section
        aria-labelledby="queue-title"
        className="neu-card flex items-start gap-3 rounded-3xl p-5 sm:p-7"
      >
        <Info className="mt-0.5 size-5 shrink-0 text-brand-700" aria-hidden />
        <div>
          <h2 id="queue-title" className="font-bold text-ink">
            {t('queue.title')}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{t('queue.preQueue')}</p>
        </div>
      </section>
    );
  }

  const headline =
    v.kind === 'yourTurn' ? t('queue.yourTurn') : v.kind === 'next' ? t('queue.next') : null;

  return (
    <section aria-labelledby="queue-title" className="neu-card space-y-4 rounded-3xl p-5 sm:p-7">
      <h2 id="queue-title" className="text-xs font-bold uppercase tracking-widest text-ink-muted">
        {t('queue.title')}
      </h2>
      <div aria-live="polite" className="space-y-4">
        {headline && <p className="text-xl font-bold text-brand-700">{headline}</p>}
        <div className="grid grid-cols-3 gap-3">
          <Stat label={t('queue.yourToken')} value={v.token === null ? '-' : String(v.token)} />
          <Stat
            label={t('queue.nowServing')}
            value={v.currentToken ? String(v.currentToken) : '-'}
          />
          {v.ahead !== null && <Stat label={t('queue.ahead')} value={String(v.ahead)} />}
        </div>
        {v.wait && (
          <p className="text-center text-sm font-semibold text-ink">
            {t('queue.waitRange', { min: v.wait.min, max: v.wait.max })}
          </p>
        )}
        {v.lateMinutes !== null && (
          <p className="text-center text-sm font-medium text-warning">
            {t('queue.lateNote', { minutes: v.lateMinutes })}
          </p>
        )}
      </div>
    </section>
  );
}
