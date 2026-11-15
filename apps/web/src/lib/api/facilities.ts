import {
  ENDPOINTS,
  FacilityPageSchema,
  FacilityProfileSchema,
  SearchResponseSchema,
  type FacilityPage,
  type FacilityProfile,
  type SearchResponse,
} from '@doqto/shared';
import { apiRequest } from './client';
import { isApiError } from './errors';

export interface FacilitySearchParams {
  city?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

/** Hospitals and clinics by city and by what was typed. */
export function searchFacilities(
  params: FacilitySearchParams,
  signal?: AbortSignal,
): Promise<FacilityPage> {
  return apiRequest(ENDPOINTS.facilities, {
    query: { ...params },
    schema: FacilityPageSchema,
    signal,
  });
}

/** One hospital or clinic page, `null` when there is none (or it is not listed). */
export async function getFacility(
  slug: string,
  signal?: AbortSignal,
): Promise<FacilityProfile | null> {
  try {
    return await apiRequest(ENDPOINTS.facility(slug), { schema: FacilityProfileSchema, signal });
  } catch (err) {
    if (isApiError(err, 'NOT_FOUND')) return null;
    throw err;
  }
}

/** One box: hospitals and clinics, and doctors. */
export function searchEverything(
  params: { q: string; city?: string },
  signal?: AbortSignal,
): Promise<SearchResponse> {
  return apiRequest(ENDPOINTS.search, {
    query: { ...params },
    schema: SearchResponseSchema,
    signal,
  });
}
