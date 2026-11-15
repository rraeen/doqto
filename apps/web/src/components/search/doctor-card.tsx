'use client';

import { mediaSrc } from '@/lib/media';
import { doctorReference, type DoctorListItem } from '@doqto/shared';
import { MapPin, Star, UserRound } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { SaveDoctorButton } from '@/components/favourites/save-button';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useT } from '@/i18n/provider';
import type { Translate } from '@/i18n/translate';
import { formatRupees } from '@/lib/money';

export function formatDistance(meters: number, t: Translate): string {
  if (meters < 1000)
    return t('search.distanceM', { m: Math.max(50, Math.round(meters / 50) * 50) });
  const km = meters / 1000;
  return t('search.distanceKm', { km: km < 10 ? km.toFixed(1) : Math.round(km) });
}

export function DoctorCard({
  doctor: d,
  labels,
  photoHost,
  title,
  bookPlaceId,
}: {
  doctor: DoctorListItem;
  labels: Record<string, string>;
  photoHost: string | null;
  /** What a hospital or clinic calls this doctor, shown under the name. */
  title?: string | null;
  /** Book at this place (a clinic page books at that clinic). */
  bookPlaceId?: string;
}) {
  const t = useT();
  const optimise = (() => {
    try {
      return Boolean(d.photoUrl && photoHost && new URL(d.photoUrl).hostname === photoHost);
    } catch {
      return false;
    }
  })();
  const card = (
    <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
      <Link href={`/d/${d.id}`} className="flex min-w-0 flex-1 gap-4 rounded-xl hover:opacity-90">
        <div className="relative size-16 shrink-0 overflow-hidden rounded-full bg-brand-50 sm:size-20">
          {d.photoUrl ? (
            <Image
              src={mediaSrc(d.photoUrl) ?? d.photoUrl}
              alt=""
              fill
              sizes="80px"
              className="object-cover"
              unoptimized={!optimise}
            />
          ) : (
            <UserRound
              className="absolute inset-0 m-auto size-8 text-brand-600 sm:size-10"
              aria-hidden
            />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate font-semibold">{d.name}</p>
          {title && <p className="truncate text-sm font-medium text-brand-700">{title}</p>}
          <p className="text-2xs font-semibold text-ink-muted">
            {t('doctorPage.doctorId')}: {doctorReference(d.id)}
          </p>
          <p className="line-clamp-2 text-sm text-ink-muted">
            {d.specialties.map((s) => labels[s] ?? s).join(', ')}
          </p>
          {d.experienceYears ? (
            <p className="text-xs text-ink-muted">
              {t('doctorPage.experience', { years: d.experienceYears })}
            </p>
          ) : null}
          {d.primaryClinic && (
            <p className="flex items-start gap-1 text-sm">
              <MapPin className="mt-0.5 size-3.5 shrink-0 text-ink-muted" aria-hidden />
              <span className="line-clamp-2">
                {[d.primaryClinic.name, d.primaryClinic.area].filter(Boolean).join(', ')}
              </span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            {d.distanceMeters !== null && (
              <Badge tone="brand">{formatDistance(d.distanceMeters, t)}</Badge>
            )}
            {d.consultFee !== null && (
              <span className="neu-inset inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-xs font-semibold text-brand-700">
                {formatRupees(d.consultFee)}
              </span>
            )}
            {d.ratingSummary && d.ratingSummary.count > 0 ? (
              <Badge tone="success">
                <Star className="size-3.5" fill="currentColor" aria-hidden />
                {t('search.rating', {
                  pct: Math.round(d.ratingSummary.recommendPct),
                  count: d.ratingSummary.count,
                })}
              </Badge>
            ) : (
              <Badge tone="brand">{t('doctorPage.newOnDoqto')}</Badge>
            )}
          </div>
        </div>
      </Link>
      <div className="grid grid-cols-2 gap-3 sm:w-52 sm:shrink-0 sm:grid-cols-1">
        <div className="flex items-center gap-2 sm:justify-between">
          <Link
            href={`/d/${d.id}`}
            className={buttonVariants({
              size: 'sm',
              className: 'neu-inset flex-1 text-brand-700 px-3',
            })}
          >
            {t('search.viewProfile')}
          </Link>
          <SaveDoctorButton doctor={d} />
        </div>
        <Link
          href={`/appointments/new?doctor=${encodeURIComponent(d.id)}${
            bookPlaceId ? `&place=${encodeURIComponent(bookPlaceId)}` : ''
          }`}
          className={buttonVariants({ size: 'sm', className: 'px-3' })}
        >
          {t('search.book')}
        </Link>
      </div>
    </Card>
  );
  return card;
}
