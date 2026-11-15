import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { facilityJsonLd, FacilityView } from '@/components/places/facility-view';
import { Page } from '@/components/shell/page';
import { getTranslator } from '@/i18n/server';
import { fetchFacilityProfile } from '@/lib/api/server';
import { specialtyLabels } from '@/lib/contract-data';
import { env } from '@/lib/env';

interface Props {
  params: Promise<{ slug: string }>;
}

// One API call per request for both the metadata and the page.
const loadFacility = cache(fetchFacilityProfile);

const photoHost = (() => {
  try {
    return process.env.R2_PUBLIC_BASE_URL ? new URL(process.env.R2_PUBLIC_BASE_URL).hostname : null;
  } catch {
    return null;
  }
})();

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [facility, { t }] = await Promise.all([loadFacility(slug), getTranslator()]);
  if (!facility) return { title: t('places.notFoundTitle'), robots: { index: false } };
  const vars = { name: facility.name, city: facility.city };
  const path = `/places/${facility.slug}`;
  const title = t('places.metaTitle', vars);
  const description = t('places.metaDescription', vars);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      title,
      description,
      url: path,
      ...(facility.photoUrl ? { images: [{ url: facility.photoUrl, alt: facility.name }] } : {}),
    },
  };
}

export default async function FacilityPage({ params }: Props) {
  const { slug } = await params;
  const [facility, { t, locale }] = await Promise.all([loadFacility(slug), getTranslator()]);
  if (!facility) notFound();
  return (
    <Page size="wide">
      <script
        type="application/ld+json"
        // Escaped in facilityJsonLd, so page text cannot break out of the script element.
        dangerouslySetInnerHTML={{
          __html: facilityJsonLd(facility, `${env.siteUrl}/places/${facility.slug}`),
        }}
      />
      <FacilityView
        facility={facility}
        t={t}
        specialties={specialtyLabels(locale)}
        photoHost={photoHost}
      />
    </Page>
  );
}
