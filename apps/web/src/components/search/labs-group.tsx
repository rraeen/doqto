'use client';

import type { LabListItem } from '@doqto/shared';
import { FlaskConical, MapPin } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/provider';
import { useLabSearch } from '@/lib/labs';

/** How many labs sit above the doctors; the rest are on the Labs switch. */
const GROUP_SIZE = 4;

function LabCard({ lab }: { lab: LabListItem }) {
  const t = useT();
  return (
    <Link
      href={`/labs/${lab.slug}`}
      className="neu-raised flex items-center gap-3 rounded-2xl p-4 hover:brightness-105"
    >
      <span
        aria-hidden
        className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-700"
      >
        <FlaskConical className="size-6" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block truncate font-semibold text-ink">{lab.name}</span>
        <span className="flex items-center gap-1 text-sm text-ink-muted">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          {lab.city}
        </span>
        {lab.matchedTests.length > 0 && (
          <span className="block text-sm font-medium text-brand-700">
            {t('labs.matched', { tests: lab.matchedTests.join(', ') })}
          </span>
        )}
      </span>
    </Link>
  );
}

/**
 * Labs that match the city or the words typed. In the doctors view this is a short group.
 * With `all`, it is the Labs side of the search switch.
 */
export function LabsGroup({
  city,
  q,
  all = false,
  onSeeAll,
}: {
  city: string;
  q: string;
  all?: boolean;
  onSeeAll?: () => void;
}) {
  const t = useT();
  const needle = q.trim().length >= 2 ? q.trim() : '';
  const found = useLabSearch(
    { ...(city ? { city } : {}), ...(needle ? { q: needle } : {}) },
    all || Boolean(city || needle),
  );
  if (!all && !city && !needle) return null;
  if (found.isPending) return <Skeleton className="h-20 w-full rounded-2xl" />;
  if (found.isError) {
    if (!all) return null;
    return (
      <p role="alert" className="text-sm text-danger">
        {t('common.somethingWrong')}
      </p>
    );
  }
  const rows = found.data?.items ?? [];
  if (rows.length === 0) {
    if (!all) return null;
    return <EmptyState icon={FlaskConical} title={t('search.labsNone')} description={t('search.labsNoneBody')} />;
  }
  const items = all ? rows : rows.slice(0, GROUP_SIZE);
  return (
    <section aria-label={t('search.labsGroupTitle')} className="space-y-2">
      {!all && <h2 className="text-sm font-semibold text-ink-muted">{t('search.labsGroupTitle')}</h2>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((lab) => (
          <li key={lab.id}>
            <LabCard lab={lab} />
          </li>
        ))}
      </ul>
      {!all && rows.length > items.length && onSeeAll && (
        <button
          type="button"
          onClick={onSeeAll}
          className="min-h-11 text-left text-sm font-semibold text-brand-700 hover:underline"
        >
          {t('search.labsGroupMore', { shown: items.length, total: rows.length })}
        </button>
      )}
    </section>
  );
}
