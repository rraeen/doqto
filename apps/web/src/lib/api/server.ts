import 'server-only';
import {
  DoctorProfileSchema,
  DoctorSearchPageSchema,
  FacilityPageSchema,
  FacilityProfileSchema,
  LabListSchema,
  LabProfileSchema,
  type FacilityProfile,
  type LabProfile,
  ENDPOINTS,
  type DoctorProfile,
} from '@doqto/shared';
import { env } from '@/lib/env';

/**
 * Server-side reads for SSR pages (public data only, no cookies). On the demo the browser uses
 * the same-origin `/api/v1`, so the server goes straight to `API_PROXY_TARGET` instead.
 */
function serverApiBase(): string {
  const target = process.env.API_PROXY_TARGET?.replace(/\/+$/, '');
  if (target) return `${target}/api/v1`;
  if (/^https?:\/\//.test(env.apiUrl)) return env.apiUrl;
  return `http://localhost:4000${env.apiUrl}`;
}

/** Public doctor profile, `null` when not found or not listed. Cached for 60 seconds. */
export async function fetchDoctorProfile(slug: string): Promise<DoctorProfile | null> {
  if (env.apiMocks) {
    const { mockPublicProfile } = await import('@/mocks/db');
    return mockPublicProfile(slug);
  }
  const res = await fetch(serverApiBase() + ENDPOINTS.doctors.bySlug(slug), {
    next: { revalidate: 60, tags: [`doctor:${slug}`] },
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Doctor profile request failed with ${res.status}`);
  return DoctorProfileSchema.parse(await res.json());
}

/**
 * The page addresses of every listed doctor, for the sitemap. Pages of 50, at most 10 of them
 * (the search itself stops at 500 doctors); cached for an hour.
 */
export async function fetchDoctorSlugs(): Promise<string[]> {
  const slugs: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const url: string =
      `${serverApiBase()}${ENDPOINTS.doctors.search}?limit=50` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    const res = await fetch(url, {
      next: { revalidate: 3600 },
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Doctor list request failed with ${res.status}`);
    const body = DoctorSearchPageSchema.parse(await res.json());
    slugs.push(...body.items.map((d) => d.slug));
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return slugs;
}

/** A hospital or clinic page, `null` when not found or not listed. Cached for 60 seconds. */
export async function fetchFacilityProfile(slug: string): Promise<FacilityProfile | null> {
  if (env.apiMocks) return null;
  const res = await fetch(serverApiBase() + ENDPOINTS.facility(slug), {
    next: { revalidate: 60, tags: [`facility:${slug}`] },
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Hospital or clinic request failed with ${res.status}`);
  return FacilityProfileSchema.parse(await res.json());
}

/** The page addresses of every listed hospital and clinic, for the sitemap. */
export async function fetchFacilitySlugs(): Promise<string[]> {
  const slugs: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const url: string =
      `${serverApiBase()}${ENDPOINTS.facilities}?limit=50` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    const res = await fetch(url, {
      next: { revalidate: 3600 },
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Facility list request failed with ${res.status}`);
    const body = FacilityPageSchema.parse(await res.json());
    slugs.push(...body.items.map((f) => f.slug));
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return slugs;
}

/** A listed lab, `null` when it is missing, unlisted or suspended. */
export async function fetchLabProfile(slug: string): Promise<LabProfile | null> {
  if (env.apiMocks) return null;
  const res = await fetch(serverApiBase() + ENDPOINTS.labs.one(slug), {
    next: { revalidate: 60, tags: [`lab:${slug}`] },
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lab request failed with ${res.status}`);
  return LabProfileSchema.parse(await res.json());
}

/** Page addresses of listed labs, for the sitemap. */
export async function fetchLabSlugs(): Promise<string[]> {
  const res = await fetch(serverApiBase() + ENDPOINTS.labs.list, {
    next: { revalidate: 3600 },
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Lab list request failed with ${res.status}`);
  const body = LabListSchema.parse(await res.json());
  return body.items.map((lab) => lab.slug);
}
