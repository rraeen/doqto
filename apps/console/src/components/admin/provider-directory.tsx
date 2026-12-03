'use client';

/**
 * The parts every provider list and detail shares (AD-01 doctors; AD-02 clinics): the searchable,
 * filtered, paged list, and suspending or restoring one provider with a reason.
 */
import { isApiError } from '@doqto/api-client';
import {
  PROVIDER_DIRECTORY_STATUSES,
  PROVIDER_REASON_MAX,
  PROVIDER_REASON_MIN,
  platformPermissionsFor,
  type ProviderDirectoryStatus,
  type ProviderSuspension,
  type VerificationStatus,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import { getMe, meKey } from '@/lib/auth';

export interface DirectoryFilter {
  q?: string;
  status?: ProviderDirectoryStatus;
  cursor?: string;
}

export interface ModerationTarget {
  id: string;
  /** True suspends, false restores. */
  suspend: boolean;
  reason: string;
}

export interface DirectoryRow {
  id: string;
  name: string;
  city: string | null;
  ownerPhone: string | null;
  verificationStatus: VerificationStatus;
  listed: boolean;
  suspended: boolean;
}

const TONE = { pending: 'warning', verified: 'success', rejected: 'danger' } as const;

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });

export function ProviderChips({ row }: { row: DirectoryRow }) {
  const t = useT();
  return (
    <span className="flex flex-wrap items-center gap-2">
      {row.suspended && <StatusChip tone="danger">{t('directory.status.suspended')}</StatusChip>}
      <StatusChip tone={TONE[row.verificationStatus]}>
        {t(`directory.status.${row.verificationStatus}`)}
      </StatusChip>
      {!row.listed && <StatusChip tone="neutral">{t('directory.notListed')}</StatusChip>}
    </span>
  );
}

export function ProviderDirectoryList<Row extends DirectoryRow>({
  title,
  description,
  queryKey,
  load,
  href,
  detail,
}: {
  title: string;
  description: string;
  queryKey: readonly string[];
  load: (
    filter: DirectoryFilter,
  ) => Promise<{ items: Row[]; nextCursor: string | null; total: number }>;
  href: (row: Row) => string;
  /** Shown under the name, after the city. */
  detail?: (row: Row) => string;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ProviderDirectoryStatus | undefined>(undefined);
  const list = useInfiniteQuery({
    queryKey: [...queryKey, 'list', q, status ?? 'all'],
    queryFn: ({ pageParam }) => load({ q: q || undefined, status, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  function search(e: FormEvent) {
    e.preventDefault();
    setQ(typed.trim());
  }

  return (
    <div>
      <PageHeader title={title} description={description} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <form className="flex flex-wrap gap-2" onSubmit={search} role="search">
          <Input
            className="max-w-sm"
            maxLength={80}
            aria-label={t('directory.search')}
            placeholder={t('directory.search')}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button type="submit" variant="outline">
            {t('directory.searchGo')}
          </Button>
        </form>
        <div className="flex flex-wrap gap-2">
          {[undefined, ...PROVIDER_DIRECTORY_STATUSES].map((s) => (
            <Button
              key={s ?? 'all'}
              type="button"
              size="sm"
              variant={status === s ? 'secondary' : 'ghost'}
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
            >
              {s ? t(`directory.status.${s}`) : t('directory.all')}
            </Button>
          ))}
        </div>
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
        <p className="text-sm text-ink-muted">{t('directory.empty')}</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-ink-muted">
            {t('directory.total', { count: list.data.pages[0]!.total })}
          </p>
          <ul className="space-y-3">
            {items.map((row) => (
              <li key={row.id}>
                <Panel>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        href={href(row)}
                        className="font-semibold text-brand-700 underline underline-offset-4"
                      >
                        {row.name}
                      </Link>
                      <p className="text-sm capitalize text-ink-muted">
                        {[row.city, detail?.(row), row.ownerPhone].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <ProviderChips row={row} />
                  </div>
                </Panel>
              </li>
            ))}
          </ul>
        </>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          variant="outline"
          disabled={list.isFetching}
          onClick={() => void list.fetchNextPage()}
        >
          {t('directory.more')}
        </Button>
      )}
    </div>
  );
}

/** Suspend or restore, each time with a reason. Buttons only with `providers.suspend`. */
export function SuspensionPanel({
  id,
  name,
  suspension,
  hint,
  change,
  onChanged,
}: {
  id: string;
  name: string;
  suspension: ProviderSuspension | null;
  /** What suspending does for this kind of provider. */
  hint: string;
  change: (target: ModerationTarget) => Promise<unknown>;
  onChanged: () => Promise<unknown> | void;
}) {
  const t = useT();
  const me = useQuery({ queryKey: meKey, queryFn: getMe, staleTime: 60_000, retry: false });
  const roles = [
    ...(me.data?.platformRole ? [me.data.platformRole] : []),
    ...(me.data?.platformRoles ?? []),
  ];
  const may = platformPermissionsFor(roles).includes('providers.suspend');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const moderate = useMutation({
    mutationFn: (text: string) => change({ id, suspend: !suspension, reason: text }),
    onSuccess: async () => {
      setOpen(false);
      setReason('');
      await onChanged();
    },
  });
  const action = suspension ? t('directory.restore', { name }) : t('directory.suspend', { name });

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < PROVIDER_REASON_MIN) return setShort(true);
    setShort(false);
    moderate.mutate(text);
  }

  return (
    <Panel title={t('directory.suspension')} description={hint}>
      <div className="space-y-2 text-sm">
        {suspension ? (
          <p className="flex flex-wrap items-center gap-2">
            <StatusChip tone="danger">{t('directory.status.suspended')}</StatusChip>
            <span className="text-ink">
              {t('directory.reasonLine', { reason: suspension.reason })}
            </span>
            <span className="text-ink-muted">
              {day(suspension.at)}
              {suspension.byName ? ` · ${suspension.byName}` : ''}
            </span>
          </p>
        ) : (
          <p className="text-ink-muted">{t('directory.notSuspended')}</p>
        )}
        {may && !open && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              moderate.reset();
              setOpen(true);
            }}
          >
            {action}
          </Button>
        )}
        {may && open && (
          <form className="space-y-2" onSubmit={submit} noValidate>
            <Field
              label={t('directory.reason')}
              error={short ? t('directory.reasonShort') : undefined}
            >
              {({ id: field, describedBy, invalid }) => (
                <Textarea
                  id={field}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  maxLength={PROVIDER_REASON_MAX}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                variant={suspension ? 'secondary' : 'danger'}
                loading={moderate.isPending}
              >
                {action}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                {t('directory.cancel')}
              </Button>
            </div>
          </form>
        )}
        {moderate.isError && (
          <p role="alert" className="text-danger">
            {isApiError(moderate.error) ? moderate.error.message : t('common.somethingWrong')}
          </p>
        )}
      </div>
    </Panel>
  );
}
