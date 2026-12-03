'use client';

import {
  LAB_PROBLEM_NOTE_MAX,
  LAB_PROBLEM_NOTE_MIN,
  LAB_PROBLEM_OUTCOMES,
  LAB_PROBLEM_STATUSES,
  type LabProblemOutcome,
  type LabProblemStatus,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { cn } from '@doqto/ui/cn';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MessageSquareWarning } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { authErrorKey } from '@/lib/admin-api';
import { basePath } from '@/lib/admin-config';
import {
  adminLabProblemsKey,
  labProblemsAdminClient,
  type LabProblemsAdminClient,
} from '@/lib/api/admin-lab-problems';

type Tab = LabProblemStatus | 'all';
const TABS: Tab[] = [...LAB_PROBLEM_STATUSES, 'all'];

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** Problems patients reported on lab bookings, in the viewer's zones (LB-22). */
export function LabProblemQueue({
  client = labProblemsAdminClient,
}: {
  client?: LabProblemsAdminClient;
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('open');
  const list = useInfiniteQuery({
    queryKey: [...adminLabProblemsKey, 'list', tab],
    queryFn: ({ pageParam }) =>
      client.list({ status: tab === 'all' ? undefined : tab, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('areas.labProblems.title')} description={t('labProblems.intro')} />
      <div role="tablist" aria-label={t('areas.labProblems.title')} className="mb-3 flex gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm font-medium',
              tab === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink',
            )}
          >
            {t(`labProblems.tab.${k}`)}
          </button>
        ))}
      </div>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : items.length === 0 ? (
        <EmptyState icon={MessageSquareWarning} title={t('labProblems.empty')} />
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-4">
                <Link
                  href={`${basePath}/lab-problems/${p.id}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {p.bookingCode}
                </Link>
                <span className="text-sm text-ink-muted">{p.labName}</span>
                <span className="text-sm">{t(`labProblems.kind.${p.kind}`)}</span>
                <StatusChip tone={p.status === 'open' ? 'warning' : 'neutral'}>
                  {t(`labProblems.status.${p.status}`)}
                </StatusChip>
                <span className="ml-auto text-xs text-ink-muted">{when(p.openedAt)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('labProblems.more')}
        </Button>
      )}
    </>
  );
}

/** One report: open the booking behind it, and close it with an outcome and a note. */
export function LabProblemDetail({
  id,
  client = labProblemsAdminClient,
}: {
  id: string;
  client?: LabProblemsAdminClient;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const problem = useQuery({
    queryKey: [...adminLabProblemsKey, 'one', id],
    queryFn: () => client.get(id),
  });
  const [outcome, setOutcome] = useState<LabProblemOutcome>('resolved');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const resolve = useMutation({
    mutationFn: () => client.resolve(id, { outcome, note: note.trim() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...adminLabProblemsKey] }),
  });

  const back = (
    <Link
      href={`${basePath}/lab-problems`}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('labProblems.back')}
    </Link>
  );
  if (!problem.data) {
    return (
      <>
        {back}
        {problem.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : (
          <p role="status" className="text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        )}
      </>
    );
  }
  const p = problem.data;

  return (
    <>
      {back}
      <PageHeader
        eyebrow={t('areas.labProblems.title')}
        title={p.bookingCode}
        actions={
          <StatusChip tone={p.status === 'open' ? 'warning' : 'neutral'}>
            {t(`labProblems.status.${p.status}`)}
          </StatusChip>
        }
      />
      <Panel title={t('labProblems.report')}>
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted">{t('labProblems.lab')}</dt>
            <dd>{p.labName}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('labProblems.problem')}</dt>
            <dd>{t(`labProblems.kind.${p.kind}`)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('labProblems.opened')}</dt>
            <dd>{when(p.openedAt)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('labProblems.booking')}</dt>
            <dd>
              <Link
                href={`${basePath}/lab-bookings/${p.bookingId}`}
                className="font-medium text-brand-700 hover:underline"
              >
                {t('labProblems.openBooking')}
              </Link>
            </dd>
          </div>
          {p.status !== 'open' && (
            <div className="sm:col-span-2">
              <dt className="text-ink-muted">{t('labProblems.decision')}</dt>
              <dd>{p.resolutionNote}</dd>
            </div>
          )}
        </dl>
      </Panel>

      {p.status === 'open' && !resolve.isSuccess && (
        <Panel className="mt-4" title={t('labProblems.resolveTitle')}>
          <div className="space-y-3 p-4" role="group" aria-label={t('labProblems.resolveTitle')}>
            <fieldset className="flex flex-wrap gap-4">
              <legend className="mb-1 text-sm font-medium">{t('labProblems.outcome')}</legend>
              {LAB_PROBLEM_OUTCOMES.map((o) => (
                <label key={o} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="outcome"
                    checked={outcome === o}
                    onChange={() => setOutcome(o)}
                  />
                  {t(`labProblems.status.${o}`)}
                </label>
              ))}
            </fieldset>
            <Field label={t('labProblems.note')} hint={t('labProblems.noteHint')}>
              {({ id: fid, describedBy }) => (
                <Textarea
                  id={fid}
                  aria-describedby={describedBy}
                  maxLength={LAB_PROBLEM_NOTE_MAX}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {resolve.isError && (
              <p role="alert" className="text-sm text-danger">
                {t(authErrorKey(resolve.error))}
              </p>
            )}
            <Button
              loading={resolve.isPending}
              onClick={() => {
                if (note.trim().length < LAB_PROBLEM_NOTE_MIN) {
                  setError(t('labProblems.noteShort'));
                  return;
                }
                setError(undefined);
                resolve.mutate();
              }}
            >
              {t('labProblems.confirm')}
            </Button>
          </div>
        </Panel>
      )}
      {resolve.isSuccess && (
        <p role="status" className="mt-4 text-sm text-success">
          {t('labProblems.done')}
        </p>
      )}
    </>
  );
}
