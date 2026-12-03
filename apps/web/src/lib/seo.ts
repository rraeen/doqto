import type { MetadataRoute } from 'next';

/** Pages a visitor who is not signed in can read: these are what search engines may index. */
export const PUBLIC_PATHS = ['/', '/labs', '/privacy', '/transparency', '/install'] as const;

/** Pages that belong to a signed-in patient or to staff. They are never indexed or listed. */
export const PRIVATE_PATHS = [
  '/appointments',
  '/records',
  '/profile',
  '/saved',
  '/notifications',
  '/consult',
  '/lab-bookings',
  '/search',
  '/login',
  '/admin',
  '/clinic',
  '/offline',
  '/api/',
];

/**
 * What search engines may crawl. A demo or staging site (`demoMode`) is not for the public, so
 * nothing on it is indexed, whatever domain it runs on.
 */
export function robotsFor(siteUrl: string, demoMode: boolean): MetadataRoute.Robots {
  if (demoMode) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: ['/', '/d/', '/labs'], disallow: PRIVATE_PATHS },
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}

/** The sitemap: the public pages, then one entry per listed doctor. Demo sites list nothing. */
export function sitemapFor(
  siteUrl: string,
  doctorSlugs: readonly string[],
  demoMode: boolean,
  facilitySlugs: readonly string[] = [],
  labSlugs: readonly string[] = [],
): MetadataRoute.Sitemap {
  if (demoMode) return [];
  const pages = PUBLIC_PATHS.map((path) => ({
    url: `${siteUrl}${path === '/' ? '' : path}`,
    changeFrequency: 'monthly' as const,
    priority: path === '/' ? 1 : 0.4,
  }));
  const doctors = [...new Set(doctorSlugs)].map((slug) => ({
    url: `${siteUrl}/d/${encodeURIComponent(slug)}`,
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }));
  const places = [...new Set(facilitySlugs)].map((slug) => ({
    url: `${siteUrl}/places/${encodeURIComponent(slug)}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }));
  const labs = [...new Set(labSlugs)].map((slug) => ({
    url: `${siteUrl}/labs/${encodeURIComponent(slug)}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }));
  return [...pages, ...doctors, ...places, ...labs];
}
