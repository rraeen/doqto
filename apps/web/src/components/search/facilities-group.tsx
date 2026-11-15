'use client';

import type { FacilityListItem } from '@doqto/shared';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, MapPin } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/provider';
import { facilitiesApi } from '@/lib/api/lazy';

/** How many hospitals and clinics sit above the doctors; the rest are reached by narrowing. */
const GROUP_SIZE = 4;

export function FacilityCard({ facility: f }: { facility: FacilityListItem }) {
  const t = useT();
  return (
    <Link
      href={`/places/${f.slug}`}
      aria-label={t('places.open', { name: f.name })}
      className="neu-raised flex items-center gap-3 rounded-2xl p-4 hover:brightness-105"
    >
      <span
        aria-hidden
        className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-700"
      >
        <Building2 className="size-6" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate font-semibold text-ink">{f.name}</span>
          <Badge tone="brand">{t(`places.type.${f.type}`)}</Badge>
        </span>
        <span className="flex items-start gap-1 text-sm text-ink-muted">
          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2">{[f.addressLine, f.city].filter(Boolean).join(', ')}</span>
        </span>
        <span className="block text-xs font-semibold text-ink-muted">
          {f.doctorCount === 1
            ? t('places.doctorsCountOne')
            : t('places.doctorsCount', { count: f.doctorCount })}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
    </Link>
  );
}

/**
 * Hospitals and clinics that match the city or the words typed, above the doctors. Their filters
 * are about doctors (fee, language, speciality), so with any of those on there is no group.
 */
export function FacilitiesGroup({ city, q }: { city: string; q: string }) {
  const t = useT();
  const found = useQuery({
    queryKey: ['facilities-search', city, q],
    queryFn: ({ signal }) =>
      facilitiesApi.searchFacilities(
        { ...(city ? { city } : {}), ...(q ? { q } : {}), limit: GROUP_SIZE },
        signal,
      ),
    staleTime: 60_000,
  });
  if (found.isPending) return <Skeleton className="h-20 w-full rounded-2xl" />;
  // A failure here must not hide the doctors: the group simply is not shown.
  if (found.isError || found.data.items.length === 0) return null;
  const { items, total } = found.data;
  return (
    <section aria-label={t('places.groupTitle')} className="space-y-2">
      <h2 className="text-sm font-semibold text-ink-muted">{t('places.groupTitle')}</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((f) => (
          <li key={f.id}>
            <FacilityCard facility={f} />
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="text-xs text-ink-muted">
          {t('places.groupMore', { shown: items.length, total })}
        </p>
      )}
    </section>
  );
}
