'use client';

import {
  ADMIN_REVIEW_FILTERS,
  REJECTION_REASONS,
  type AdminReviewFilter,
  type AdminReviewItem,
  type RejectionReason,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { cn } from '@doqto/ui/cn';
import { Field, Textarea, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import {
  approveReview,
  authErrorKey,
  listReviews,
  rejectReview,
  reviewsKey,
} from '@/lib/admin-api';
import { RatingRow } from '@/components/reviews/rating-row';
import { formatWhen } from './requests-list';

/**
 * Every patient review waits here before it goes public. The risk score is only a hint: the team
 * approves or rejects each one, and can take down a published review that was reported.
 */
export function ReviewsQueue() {
  const t = useT();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AdminReviewFilter>('held_for_review');
  const [rejecting, setRejecting] = useState<string>();
  const [reason, setReason] = useState<RejectionReason>('not_a_visit');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();

  const list = useQuery({ queryKey: reviewsKey(tab), queryFn: () => listReviews(tab) });

  const done = async () => {
    setRejecting(undefined);
    setNote('');
    setMessage({ ok: true, text: t('reviews.done') });
    await queryClient.invalidateQueries({ queryKey: ['admin', 'reviews'] });
  };
  const failed = (err: unknown) => {
    setMessage({ ok: false, text: t(authErrorKey(err)) });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'reviews'] });
  };
  const approve = useMutation({
    mutationFn: (id: string) => approveReview(id),
    onSuccess: done,
    onError: failed,
  });
  const reject = useMutation({
    mutationFn: (v: { id: string; reason: RejectionReason; note: string }) =>
      rejectReview(v.id, { reason: v.reason, ...(v.note.trim() ? { note: v.note.trim() } : {}) }),
    onSuccess: done,
    onError: failed,
  });
  const busy = approve.isPending || reject.isPending;

  const labels = {
    waitTime: t('reviews.dims.waitTime'),
    explanation: t('reviews.dims.explanation'),
    behaviour: t('reviews.dims.behaviour'),
    facilities: t('reviews.dims.facilities'),
    valueForMoney: t('reviews.dims.valueForMoney'),
  };

  function card(r: AdminReviewItem) {
    return (
      <li key={r.id} className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-semibold text-ink">
              {t('reviews.forDoctor', { doctor: r.doctor.name })}
            </p>
            <p className="text-xs text-ink-muted">
              {t('reviews.by', { name: r.reviewerName })} · {formatWhen(r.submittedAt)} ·{' '}
              {t(`reviews.recommend.${r.wouldRecommend}`)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone={r.fraudScore >= 40 ? 'warning' : 'neutral'}>
              {t('reviews.risk', { score: r.fraudScore })}
            </StatusChip>
            {r.reportCount > 0 && (
              <StatusChip tone="danger">{t('reviews.reports', { n: r.reportCount })}</StatusChip>
            )}
          </div>
        </div>
        <RatingRow ratings={r.ratings} labels={labels} />
        <p className="whitespace-pre-line text-sm text-ink">{r.text ?? t('reviews.noText')}</p>
        {r.fraudSignals.length > 0 && (
          <p className="text-xs text-ink-muted">
            {t('reviews.riskHint')} ({r.fraudSignals.join(', ')})
          </p>
        )}

        {rejecting === r.id ? (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <p className="text-sm font-semibold text-ink">{t('reviews.rejectTitle')}</p>
            <Field label={t('reviews.reasonLabel')}>
              {({ id: fieldId }) => (
                <select
                  id={fieldId}
                  className={cn(inputClass)}
                  value={reason}
                  onChange={(e) => setReason(e.target.value as RejectionReason)}
                >
                  {REJECTION_REASONS.map((k) => (
                    <option key={k} value={k}>
                      {t(`reviews.reasons.${k}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('reviews.noteLabel')}>
              {({ id: fieldId }) => (
                <Textarea
                  id={fieldId}
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button
                variant="danger"
                size="sm"
                loading={reject.isPending}
                disabled={busy}
                onClick={() => reject.mutate({ id: r.id, reason, note })}
              >
                {t('reviews.confirmReject')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setRejecting(undefined)}>
                {t('reviews.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {r.state === 'held_for_review' && (
              <Button
                size="sm"
                loading={approve.isPending && approve.variables === r.id}
                disabled={busy}
                onClick={() => approve.mutate(r.id)}
              >
                {t('reviews.approve')}
              </Button>
            )}
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => {
                setReason('not_a_visit');
                setRejecting(r.id);
              }}
            >
              {t('reviews.reject')}
            </Button>
          </div>
        )}
      </li>
    );
  }

  return (
    <>
      <PageHeader title={t('areas.reviews.title')} description={t('areas.reviews.description')} />
      <div role="tablist" className="mb-4 flex gap-2">
        {ADMIN_REVIEW_FILTERS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm font-semibold',
              tab === k
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-line text-ink-muted',
            )}
          >
            {t(k === 'reported' ? 'reviews.tabReported' : 'reviews.tabWaiting')}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {message && (
          <p
            role={message.ok ? 'status' : 'alert'}
            className={cn('mb-4 text-sm', message.ok ? 'text-success' : 'text-danger')}
          >
            {message.text}
          </p>
        )}
      </div>
      <Panel>
        {list.isError ? (
          <p role="alert" className="p-4 text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : list.isPending ? (
          <p role="status" className="p-4 text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        ) : list.data.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">
            {t(tab === 'reported' ? 'reviews.emptyReported' : 'reviews.empty')}
          </p>
        ) : (
          <ul className="divide-y divide-line">{list.data.items.map(card)}</ul>
        )}
      </Panel>
    </>
  );
}
