'use client';

import type { DoctorStatus } from '@doqto/shared';
import { Radio, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import {
  describeDoctorStatus,
  isStale,
  useDoctorStatus,
  type UpdatedView,
} from '@/lib/live-status';
import { cn } from '@/lib/cn';
import { useNow } from '@/lib/use-now';

/** `HH:mm` in IST, in the reader's language. */
export function istTime(iso: string | number, tag: string): string {
  return new Intl.DateTimeFormat(tag, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));
}

/**
 * Today's status for the doctor page. The server's copy paints first, then it polls every 30 s.
 * Old or unknown data is labelled as such and never shown with a confident look (D5).
 */
export function LiveStatus({
  doctorId,
  initial,
  bookHref,
}: {
  doctorId: string;
  initial: DoctorStatus | null;
  bookHref?: string;
}) {
  const { t, locale } = useI18n();
  const tag = locale === 'hi' ? 'hi-IN' : 'en-IN';
  const now = useNow();
  const q = useDoctorStatus(doctorId, initial);

  if (!q.data) {
    if (q.isError) return null; // No data and the poll failed: show nothing rather than a guess.
    return (
      <Card aria-busy className="space-y-3">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-4 w-48" />
      </Card>
    );
  }

  const v = describeDoctorStatus(q.data, now);
  const stale = isStale(q.dataUpdatedAt, now);
  const failed = q.isError;

  const updatedText = (u: UpdatedView): string | null =>
    u.kind === 'never'
      ? null
      : u.kind === 'justNow'
        ? t('liveStatus.updatedJustNow')
        : t('liveStatus.updatedAgo', { minutes: u.minutes });

  const footer = stale
    ? t('liveStatus.updatedAt', { time: istTime(q.dataUpdatedAt, tag) })
    : updatedText(v.updated);

  return (
    <Card
      role="region"
      aria-labelledby="live-status-title"
      className={cn('space-y-3', stale && 'opacity-70')}
      data-stale={stale ? 'true' : undefined}
    >
      <div className="flex items-center gap-2">
        <Radio
          className={cn(
            'size-5 text-ink-muted',
            v.state === 'in_clinic' && !stale && 'text-success motion-safe:animate-pulse',
          )}
          aria-hidden
        />
        <h2 id="live-status-title" className="font-medium">
          {t('liveStatus.title')}
        </h2>
        <Badge tone={stale ? 'neutral' : v.tone} className="ml-auto">
          {t(v.label)}
        </Badge>
      </div>

      <div aria-live="polite" className="space-y-1 text-sm">
        {v.showQueue && (
          <p className="font-semibold text-ink">
            {v.currentToken
              ? t('liveStatus.nowServing', { token: v.currentToken })
              : t('liveStatus.noneServing')}
          </p>
        )}
        {v.showQueue && (
          <p className="text-ink-muted">{t('liveStatus.waiting', { count: v.waiting })}</p>
        )}
        {v.late && (
          <p className="font-medium text-warning">
            {v.late.etaAt
              ? t('liveStatus.lateEta', {
                  minutes: v.late.minutes,
                  time: istTime(v.late.etaAt, tag),
                })
              : t('liveStatus.lateBy', { minutes: v.late.minutes })}
          </p>
        )}
        {v.body && <p className="text-ink-muted">{t(v.body)}</p>}
        {v.message && <p className="text-ink">{v.message}</p>}
      </div>

      {stale && (
        <p className="flex items-start gap-2 text-xs text-ink-muted">
          <WifiOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('liveStatus.staleNote')}
        </p>
      )}
      {failed && !stale && (
        <p className="text-xs text-ink-muted">{t('liveStatus.refreshFailed')}</p>
      )}

      {footer && <p className="text-xs text-ink-muted">{footer}</p>}

      {v.offerOtherDay && bookHref && (
        <Link href={bookHref} className="inline-block text-sm font-semibold text-brand-700">
          {t('liveStatus.bookAnotherDay')}
        </Link>
      )}
    </Card>
  );
}
