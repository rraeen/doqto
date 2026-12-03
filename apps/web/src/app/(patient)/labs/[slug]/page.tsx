import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache, Suspense } from 'react';
import { LabProfile } from '@/components/labs/lab-profile';
import { Page } from '@/components/shell/page';
import { getTranslator } from '@/i18n/server';
import { fetchLabProfile } from '@/lib/api/server';
import { env } from '@/lib/env';

interface Props {
  params: Promise<{ slug: string }>;
}

const loadLab = cache(fetchLabProfile);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (env.apiMocks) return { title: 'Lab' };
  const [lab, { t }] = await Promise.all([loadLab(slug), getTranslator()]);
  if (!lab) return { title: t('labs.notFoundTitle'), robots: { index: false } };
  const path = `/labs/${lab.slug}`;
  const title = t('labs.metaTitle', { name: lab.name, city: lab.city });
  const description = t('labs.metaDescription', { name: lab.name, city: lab.city });
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', title, description, url: path },
  };
}

export default async function LabRoute({ params }: Props) {
  const { slug } = await params;
  const lab = env.apiMocks ? null : await loadLab(slug);
  if (!env.apiMocks && !lab) notFound();
  const data = lab
    ? {
        '@context': 'https://schema.org',
        '@type': 'DiagnosticLab',
        name: lab.name,
        url: `${env.siteUrl}/labs/${lab.slug}`,
        address: {
          '@type': 'PostalAddress',
          streetAddress: lab.address,
          addressLocality: lab.city,
          addressCountry: 'IN',
        },
        ...(lab.phone ? { telephone: lab.phone } : {}),
        ...(lab.about ? { description: lab.about } : {}),
      }
    : null;
  return (
    <Page size="medium">
      {data && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
        />
      )}
      <Suspense>
        <LabProfile slug={slug} />
      </Suspense>
    </Page>
  );
}
