'use client';

import { Heart } from 'lucide-react';
import Link from 'next/link';
import { DoctorCard } from '@/components/search/doctor-card';
import { PageTitle } from '@/components/shell/page';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/provider';
import { useFavourites } from './use-favourites';

/** The doctors the patient saved, as the same cards as in search. */
export function SavedPage({
  specialties,
  photoHost,
}: {
  specialties: { key: string; label: string }[];
  photoHost: string | null;
}) {
  const t = useT();
  const saved = useFavourites();
  const labels = Object.fromEntries(specialties.map((s) => [s.key, s.label]));

  return (
    <div className="space-y-4">
      <PageTitle>{t('favourites.title')}</PageTitle>
      <p className="text-sm text-ink-muted">{t('favourites.intro')}</p>
      {saved.isPending ? (
        <div className="grid gap-4" aria-busy>
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : saved.isError ? (
        <LoadError error={saved.error} onRetry={() => void saved.refetch()} />
      ) : saved.data.items.length === 0 ? (
        <EmptyState
          icon={Heart}
          title={t('favourites.empty')}
          description={t('favourites.emptyBody')}
          action={
            <Link href="/search" className={buttonVariants({ className: 'px-8' })}>
              {t('favourites.findDoctors')}
            </Link>
          }
        />
      ) : (
        <ul className="grid gap-4">
          {saved.data.items.map((d) => (
            <li key={d.id}>
              <DoctorCard doctor={d} labels={labels} photoHost={photoHost} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
