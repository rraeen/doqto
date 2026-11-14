'use client';

import type { MyReview } from '@doqto/shared';
import { useI18n } from '@/i18n/provider';
import { REJECTION_KEY } from './labels';

/**
 * Where the patient's own review stands: waiting for the Doqto team, not published (and why), and
 * the doctor's reply once there is one. A published review with no reply shows nothing extra.
 */
export function ReviewStatus({ review }: { review: MyReview }) {
  const { t } = useI18n();
  const waiting = review.state === 'held_for_review' || review.state === 'pending_checks';
  const rejected = review.state === 'hidden' || review.state === 'removed';
  return (
    <>
      {waiting && (
        <p className="rounded-xl bg-warning-bg px-4 py-2 text-sm font-medium text-warning">
          {t('reviews.beingChecked')}
        </p>
      )}
      {rejected && (
        <div className="space-y-1 rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">
          <p className="font-semibold">{t('reviews.notPublished')}</p>
          {review.rejection && (
            <>
              <p>
                {t('reviews.notPublishedReason', {
                  reason: t(REJECTION_KEY[review.rejection.reason]),
                })}
              </p>
              {review.rejection.note && <p>{review.rejection.note}</p>}
            </>
          )}
        </div>
      )}
      {review.reply && (
        <div className="space-y-1 rounded-xl bg-surface px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t('reviews.doctorReply')}
          </p>
          <p className="whitespace-pre-line text-sm text-ink">{review.reply.text}</p>
        </div>
      )}
    </>
  );
}
