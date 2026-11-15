// No hooks and no 'use client': rendered on the server for /places/<slug>. The doctor cards inside
// are client components, which a server page may render.
import type { FacilityProfile } from '@doqto/shared';
import { Building2, MapPin, Navigation, Phone } from 'lucide-react';
import Image from 'next/image';
import { DoctorCard } from '@/components/search/doctor-card';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import type { Translate } from '@/i18n/translate';
import { mediaSrc } from '@/lib/media';

export interface FacilityViewProps {
  facility: FacilityProfile;
  t: Translate;
  specialties: Record<string, string>;
  /** Hostname whose photos next/image may optimise; others load as is. */
  photoHost: string | null;
}

function canOptimise(url: string, host: string | null) {
  try {
    return Boolean(host && new URL(url).hostname === host);
  } catch {
    return false;
  }
}

export function FacilityView({ facility: f, t, specialties, photoHost }: FacilityViewProps) {
  return (
    <article className="space-y-6">
      <header className="flex gap-4">
        <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-brand-50 text-brand-700 sm:size-24">
          {f.photoUrl ? (
            <Image
              src={mediaSrc(f.photoUrl) ?? f.photoUrl}
              alt={f.name}
              fill
              sizes="96px"
              priority
              className="object-cover"
              unoptimized={!canOptimise(f.photoUrl, photoHost)}
            />
          ) : (
            <Building2 className="size-8 sm:size-12" aria-hidden />
          )}
        </div>
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-bold leading-tight md:text-3xl">{f.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{t(`places.type.${f.type}`)}</Badge>
            <span className="text-sm text-ink-muted">
              {f.doctorCount === 1
                ? t('places.doctorsCountOne')
                : t('places.doctorsCount', { count: f.doctorCount })}
            </span>
          </div>
          <p className="flex items-start gap-1 text-ink-muted">
            <MapPin className="mt-1 size-4 shrink-0" aria-hidden />
            <span>{[f.addressLine, f.city, f.state].filter(Boolean).join(', ')}</span>
          </p>
        </div>
      </header>

      {f.about && (
        <section aria-labelledby="place-about" className="space-y-2">
          <h2 id="place-about" className="text-lg font-semibold">
            {t('places.about')}
          </h2>
          <p className="whitespace-pre-line text-ink">{f.about}</p>
        </section>
      )}

      <section aria-labelledby="place-where" className="space-y-3">
        <h2 id="place-where" className="text-lg font-semibold">
          {t('places.where')}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {f.places.map((p) => {
            const phone = p.phone ?? f.phone;
            return (
              <li key={p.id}>
                <Card className="space-y-2">
                  <p className="font-semibold">{p.name}</p>
                  <p className="text-sm text-ink-muted">
                    {[p.address.line1, p.address.area, p.address.city, p.address.pincode]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  <div className="flex flex-wrap gap-4 text-sm font-semibold text-brand-700">
                    {p.mapsUrl && (
                      <a
                        href={p.mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center gap-1.5 hover:underline"
                      >
                        <Navigation className="size-4" aria-hidden />
                        {t('places.directions')}
                      </a>
                    )}
                    {phone && (
                      <a
                        href={`tel:${phone}`}
                        className="inline-flex min-h-11 items-center gap-1.5 hover:underline"
                      >
                        <Phone className="size-4" aria-hidden />
                        {t('places.call', { phone })}
                      </a>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="place-doctors" className="space-y-3">
        <h2 id="place-doctors" className="text-lg font-semibold">
          {t('places.doctorsTitle')}
        </h2>
        {f.doctors.length === 0 ? (
          <p className="text-ink-muted">{t('places.noDoctors')}</p>
        ) : (
          <ul className="grid gap-4">
            {f.doctors.map((d) => (
              <li key={d.id}>
                <DoctorCard
                  doctor={d}
                  title={d.title}
                  labels={specialties}
                  photoHost={photoHost}
                  bookPlaceId={d.primaryClinic?.id}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-ink-muted">{t('places.reviewsNote')}</p>
      </section>
    </article>
  );
}

/** Structured data for search engines; `<` is escaped so page text cannot end the script. */
export function facilityJsonLd(f: FacilityProfile, url: string): string {
  const place = f.places[0];
  const data = {
    '@context': 'https://schema.org',
    '@type': f.type === 'hospital' ? 'Hospital' : 'MedicalClinic',
    name: f.name,
    url,
    ...(f.photoUrl ? { image: f.photoUrl } : {}),
    ...(f.about ? { description: f.about } : {}),
    ...(f.phone ? { telephone: f.phone } : {}),
    address: {
      '@type': 'PostalAddress',
      streetAddress: f.addressLine,
      addressLocality: f.city,
      addressRegion: f.state,
      addressCountry: 'IN',
    },
    ...(place?.location
      ? {
          geo: {
            '@type': 'GeoCoordinates',
            latitude: place.location.coordinates[1],
            longitude: place.location.coordinates[0],
          },
        }
      : {}),
    ...(f.doctors.length
      ? { employee: f.doctors.map((d) => ({ '@type': 'Physician', name: d.name })) }
      : {}),
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
