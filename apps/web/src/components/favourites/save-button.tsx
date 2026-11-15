'use client';

import type { DoctorListItem } from '@doqto/shared';
import { isApiError } from '@/lib/api/errors';
import { Heart } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from '@/components/ui/toast';
import { useT } from '@/i18n/provider';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/session';
import { useIsSaved, useToggleFavourite } from './use-favourites';

/**
 * The heart on a doctor: saves them to the patient's own list, or removes them. Signed out, it
 * takes the person to sign in and brings them back here. `doctor` is the whole card when there is
 * one (the list then updates at once); the profile page passes just the id and the name.
 */
export function SaveDoctorButton({
  doctor,
  className,
}: {
  doctor: Pick<DoctorListItem, 'id' | 'name'> | DoctorListItem;
  className?: string;
}) {
  const t = useT();
  const me = useMe();
  const saved = useIsSaved(doctor.id);
  const toggle = useToggleFavourite();
  const pathname = usePathname();
  const router = useRouter();
  const base = cn(
    'neu-raised grid size-11 shrink-0 place-items-center rounded-full text-brand-700 hover:brightness-105',
    className,
  );

  if (me.data === null) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        // Come back to this page with its search once signed in.
        onClick={(e) => {
          e.preventDefault();
          const here = `${window.location.pathname}${window.location.search}`;
          router.push(`/login?next=${encodeURIComponent(here)}`);
        }}
        aria-label={t('favourites.signIn')}
        title={t('favourites.signIn')}
        className={base}
      >
        <Heart className="size-5" aria-hidden />
      </Link>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={
        saved
          ? t('favourites.saved', { name: doctor.name })
          : t('favourites.save', { name: doctor.name })
      }
      disabled={!me.data || toggle.isPending}
      className={cn(base, saved && 'neu-inset')}
      onClick={() =>
        toggle.mutate(
          { doctor, save: !saved },
          {
            onSuccess: () =>
              toast(saved ? t('favourites.removedToast') : t('favourites.savedToast')),
            onError: (err) =>
              toast(isApiError(err, 'CONFLICT') ? t('favourites.limit') : t('favourites.failed')),
          },
        )
      }
    >
      <Heart className="size-5" fill={saved ? 'currentColor' : 'none'} aria-hidden />
    </button>
  );
}
