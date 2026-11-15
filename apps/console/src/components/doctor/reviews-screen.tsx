'use client';

import { isApiError } from '@doqto/api-client';
import { REPLY_EDIT_HOURS, REPLY_MAX, type PublicReview } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { cn } from '@doqto/ui/cn';
import { Field, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { RatingRow } from '@/components/reviews/rating-row';
import { useT } from '@/i18n/provider';
import { doctorReviewsKey, getDoctorReviews, replyToReview } from '@/lib/auth';
import { useClinicUnit } from './schedule-editor';

const HOUR = 3_600_000;
/** A reply can be changed for this long after it was posted (the server enforces it too). */
const editableUntil = (r: PublicReview): number | null =>
  r.reply ? Date.parse(r.reply.at) + REPLY_EDIT_HOURS * HOUR : null;

const whenText = (ms: number) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(ms));

/**
 * The doctor's approved reviews, with one public reply each. Reviews still waiting for the Doqto
 * team are only counted: their text is not shown until they are approved. There is no way here to
 * hide, approve or change a review (ADR 0008).
 */
export function ReviewsScreen() {
  const t = useT();
  const queryClient = useQueryClient();
  const { unitId, loading } = useClinicUnit();
  const list = useQuery({
    queryKey: doctorReviewsKey(unitId ?? ''),
    queryFn: () => getDoctorReviews(unitId!),
    enabled: Boolean(unitId),
    retry: false,
  });

  const [replying, setReplying] = useState<string>();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  // When the screen opened; a reply is judged editable against it (the server decides for real).
  const [now] = useState(() => Date.now());

  const send = useMutation({
    mutationFn: (v: { id: string; text: string }) => replyToReview(unitId!, v.id, v.text),
    onSuccess: async (_r, v) => {
      const wasEdit = Boolean(list.data?.items.find((i) => i.id === v.id)?.reply);
      setReplying(undefined);
      setText('');
      setError(undefined);
      setMessage(t(wasEdit ? 'reviews.saved' : 'reviews.posted'));
      await queryClient.invalidateQueries({ queryKey: ['console', 'reviews'] });
    },
    onError: (err) => {
      setMessage(undefined);
      setError(
        isApiError(err, 'VALIDATION_FAILED')
          ? t('reviews.blocked')
          : isApiError(err, 'CONFLICT')
            ? t('reviews.conflict')
            : t('common.somethingWrong'),
      );
    },
  });

  function submit(id: string) {
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setError(t('reviews.tooShort'));
      return;
    }
    setError(undefined);
    send.mutate({ id, text: trimmed });
  }

  const header = (
    <PageHeader title={t('areas.reviews.title')} description={t('areas.reviews.description')} />
  );
  if (loading) {
    return (
      <>
        {header}
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (!unitId) {
    return (
      <>
        {header}
        <Panel>
          <p className="p-4 text-sm text-ink-muted">{t('reviews.notApproved')}</p>
        </Panel>
      </>
    );
  }
  if (list.isError) {
    return (
      <>
        {header}
        <Panel>
          <p role="alert" className="p-4 text-sm text-danger">
            {isApiError(list.error, 'FORBIDDEN')
              ? t('reviews.ownerOnly')
              : t('common.somethingWrong')}
          </p>
        </Panel>
      </>
    );
  }

  const labels = {
    waitTime: t('reviews.dims.waitTime'),
    explanation: t('reviews.dims.explanation'),
    behaviour: t('reviews.dims.behaviour'),
    facilities: t('reviews.dims.facilities'),
    valueForMoney: t('reviews.dims.valueForMoney'),
  };

  function card(r: PublicReview) {
    const until = editableUntil(r);
    const canEdit = until !== null && until > now;
    const open = replying === r.id;
    return (
      <li key={r.id} className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span className="font-semibold text-ink">{r.reviewerName}</span>
          <span>{t('reviews.visitMonth', { month: r.visitMonth })}</span>
          <span>{t(`reviews.recommend.${r.wouldRecommend}`)}</span>
          {r.earlierVisit && <StatusChip tone="neutral">{t('reviews.earlierVisit')}</StatusChip>}
        </div>
        <RatingRow ratings={r.ratings} labels={labels} />
        <p className="whitespace-pre-line text-sm text-ink">{r.text ?? t('reviews.noText')}</p>

        {r.reply && !open && (
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs font-semibold text-ink-muted">{t('reviews.yourReply')}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-ink">{r.reply.text}</p>
            <p className="mt-1 text-xs text-ink-muted">
              {canEdit ? t('reviews.editUntil', { time: whenText(until) }) : t('reviews.locked')}
            </p>
          </div>
        )}

        {open ? (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <Field label={t('reviews.replyLabel')} hint={t('reviews.replyHint')} error={error}>
              {({ id: fieldId, describedBy, invalid }) => (
                <Textarea
                  id={fieldId}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={text}
                  maxLength={REPLY_MAX}
                  onChange={(e) => setText(e.target.value)}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button
                size="sm"
                loading={send.isPending}
                disabled={send.isPending}
                onClick={() => submit(r.id)}
              >
                {t(r.reply ? 'reviews.save' : 'reviews.post')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setReplying(undefined);
                  setError(undefined);
                }}
              >
                {t('reviews.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          (!r.reply || canEdit) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setReplying(r.id);
                setText(r.reply?.text ?? '');
                setError(undefined);
                setMessage(undefined);
              }}
            >
              {t(r.reply ? 'reviews.editReply' : 'reviews.reply')}
            </Button>
          )
        )}
      </li>
    );
  }

  const data = list.data;
  return (
    <>
      {header}
      <div aria-live="polite">
        {message && (
          <p role="status" className={cn('mb-4 text-sm text-success')}>
            {message}
          </p>
        )}
      </div>
      {data && data.pendingCount > 0 && (
        <p className="mb-4 text-sm text-ink-muted">
          {t('reviews.pending', { n: data.pendingCount })}
        </p>
      )}
      <Panel>
        {!data ? (
          <p role="status" className="p-4 text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        ) : data.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">{t('reviews.empty')}</p>
        ) : (
          <ul className="divide-y divide-line">{data.items.map(card)}</ul>
        )}
      </Panel>
    </>
  );
}
