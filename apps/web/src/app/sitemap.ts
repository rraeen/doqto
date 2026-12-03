import type { MetadataRoute } from 'next';
import { fetchDoctorSlugs, fetchFacilitySlugs, fetchLabSlugs } from '@/lib/api/server';
import { env } from '@/lib/env';
import { sitemapFor } from '@/lib/seo';

// The doctors change as they are approved or unlisted: rebuild the list once an hour.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (env.demoMode) return sitemapFor(env.siteUrl, [], true);
  // A sitemap with the public pages is better than none when the API is down: leave the doctors out.
  const [slugs, places, labs] = await Promise.all([
    fetchDoctorSlugs().catch(() => []),
    fetchFacilitySlugs().catch(() => []),
    fetchLabSlugs().catch(() => []),
  ]);
  return sitemapFor(env.siteUrl, slugs, false, places, labs);
}
