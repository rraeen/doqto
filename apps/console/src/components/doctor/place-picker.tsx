'use client';

import { cn } from '@doqto/ui/cn';
import { inputClass } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useT } from '@/i18n/provider';
import { getPlaces, placesKey } from '@/lib/auth';

/**
 * Which of the doctor's places a screen shows: `?place=<id>` in the address, none for their own.
 * The address keeps the choice on reload and lets a link open a given clinic.
 */
export function usePlaceId(): string | undefined {
  return useSearchParams().get('place') ?? undefined;
}

/**
 * A doctor who works at one place never sees this. With several (their own and clinics they are
 * linked to) it lets them switch; hours, queue and bookings are kept per place.
 */
export function PlacePicker({ unitId }: { unitId: string | undefined }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const places = useQuery({
    queryKey: placesKey(unitId ?? ''),
    queryFn: () => getPlaces(unitId!),
    enabled: Boolean(unitId),
  });
  const items = places.data?.items ?? [];
  if (items.length < 2) return null;
  const own = items.find((p) => p.own)?.id;
  const chosen = params.get('place') ?? own;

  const choose = (id: string) => {
    const next = new URLSearchParams(params.toString());
    if (id === own) next.delete('place');
    else next.set('place', id);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <label className="mb-4 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
      {t('place.label')}
      <select
        className={cn(inputClass, 'h-10 w-auto min-w-56 max-w-full rounded-sm px-3 text-sm')}
        value={chosen}
        onChange={(e) => choose(e.target.value)}
      >
        {items.map((p) => (
          <option key={p.id} value={p.id}>
            {p.own ? t('place.own', { name: p.name }) : p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Shown when the address names a place the doctor does not work at (any more): a link they ended,
 * an old bookmark. Nothing can be edited there, so say so and offer their own place.
 */
export function PlaceGone() {
  const t = useT();
  const pathname = usePathname();
  return (
    <Panel>
      <p role="alert" className="p-4 text-sm text-ink-muted">
        {t('place.gone')}{' '}
        <Link href={pathname} className="font-medium text-brand-700 underline">
          {t('place.backToOwn')}
        </Link>
      </p>
    </Panel>
  );
}
