import {
  DoctorSearchPageSchema,
  type DoctorSearchPage,
  DoctorProfileSchema,
  DoctorStatusSchema,
  ENDPOINTS,
  type DoctorProfile,
  type DoctorStatus,
  type DoctorSort,
  type Gender,
  type SpecialtyKey,
} from '@doqto/shared';
import { apiRequest } from './client';
import { isApiError } from './errors';

export interface DoctorSearchParams {
  city?: string;
  specialty?: SpecialtyKey;
  /** `lat,lng` */
  near?: string;
  q?: string;
  /** How to order the results; `best` (the default) is the ranking. */
  sort?: DoctorSort;
  /** Most the consultation fee can be, in paise. */
  maxFee?: number;
  language?: string;
  gender?: Gender;
  /** Years of experience, at least. */
  minExperience?: number;
  /** Only doctors with hours today who are not on leave. */
  availableToday?: 'true';
  cursor?: string;
  /** Page size, 1 to 50; the API's default is 20. */
  limit?: number;
}

export function searchDoctors(
  params: DoctorSearchParams,
  signal?: AbortSignal,
): Promise<DoctorSearchPage> {
  return apiRequest(ENDPOINTS.doctors.search, {
    query: { ...params },
    schema: DoctorSearchPageSchema,
    signal,
  });
}

/** Public profile from the browser (the mock-mode fallback for doctors created in this browser). */
export async function getDoctorBySlug(
  slug: string,
  signal?: AbortSignal,
): Promise<DoctorProfile | null> {
  try {
    return await apiRequest(ENDPOINTS.doctors.bySlug(slug), {
      schema: DoctorProfileSchema,
      signal,
    });
  } catch (err) {
    if (isApiError(err, 'NOT_FOUND')) return null;
    throw err;
  }
}

/** Today's live status of a doctor. Public, cached at the edge for 15 s, never carries patient data. */
export function getDoctorStatus(id: string, signal?: AbortSignal): Promise<DoctorStatus> {
  return apiRequest(ENDPOINTS.doctors.status(id), { schema: DoctorStatusSchema, signal });
}
