import { DOCTOR_SORTS, GENDERS, type DoctorSort, type Gender } from '@doqto/shared';
import type { DoctorSearchParams } from '@/lib/api/doctors';

/** Languages a patient can ask for (the ones doctors can list). */
export const SEARCH_LANGUAGES = ['Hindi', 'English', 'Urdu', 'Punjabi', 'Bengali', 'Bhojpuri'];
/** Fee ceilings offered, in rupees. */
export const FEE_STEPS = [300, 500, 1000, 2000];
/** Experience floors offered, in years. */
export const EXPERIENCE_STEPS = [5, 10, 20];

/**
 * The sort and filters of a search, as they sit in the link: `sort`, `fee` (rupees), `lang`,
 * `gender`, `exp` (years) and `today`. A link with a value that is not allowed is read as if the
 * value were absent, so a typed or old link never breaks the page.
 */
export interface SearchFilters {
  sort: DoctorSort;
  /** Most the consultation can cost, in rupees. */
  maxFee: number | null;
  language: string | null;
  gender: Gender | null;
  minExperience: number | null;
  availableToday: boolean;
}

export const NO_FILTERS: SearchFilters = {
  sort: 'best',
  maxFee: null,
  language: null,
  gender: null,
  minExperience: null,
  availableToday: false,
};

const oneOf = <T extends number>(value: string | null, allowed: readonly T[]): T | null => {
  const n = Number(value);
  return value !== null && allowed.includes(n as T) ? (n as T) : null;
};

export function readFilters(params: { get(name: string): string | null }): SearchFilters {
  const sort = params.get('sort');
  const gender = params.get('gender');
  const language = params.get('lang');
  return {
    sort: DOCTOR_SORTS.includes(sort as DoctorSort) ? (sort as DoctorSort) : 'best',
    maxFee: oneOf(params.get('fee'), FEE_STEPS),
    language: language && SEARCH_LANGUAGES.includes(language) ? language : null,
    gender: GENDERS.includes(gender as Gender) ? (gender as Gender) : null,
    minExperience: oneOf(params.get('exp'), EXPERIENCE_STEPS),
    availableToday: params.get('today') === '1',
  };
}

/** Writes the filters into `sp`, leaving out whatever is not set (so a clean link stays short). */
export function writeFilters(sp: URLSearchParams, f: SearchFilters): void {
  if (f.sort !== 'best') sp.set('sort', f.sort);
  if (f.maxFee !== null) sp.set('fee', String(f.maxFee));
  if (f.language) sp.set('lang', f.language);
  if (f.gender) sp.set('gender', f.gender);
  if (f.minExperience !== null) sp.set('exp', String(f.minExperience));
  if (f.availableToday) sp.set('today', '1');
}

/** The API's names for the filters. Without a location, "nearest" is not offered, so it is `best`. */
export function toApiParams(f: SearchFilters, hasLocation: boolean): Partial<DoctorSearchParams> {
  const sort = f.sort === 'nearest' && !hasLocation ? 'best' : f.sort;
  return {
    ...(sort !== 'best' ? { sort } : {}),
    ...(f.maxFee !== null ? { maxFee: f.maxFee * 100 } : {}),
    ...(f.language ? { language: f.language } : {}),
    ...(f.gender ? { gender: f.gender } : {}),
    ...(f.minExperience !== null ? { minExperience: f.minExperience } : {}),
    ...(f.availableToday ? { availableToday: 'true' as const } : {}),
  };
}

/** How many filters are on (the sort does not count: it only orders). */
export function activeFilterCount(f: SearchFilters): number {
  return [
    f.maxFee !== null,
    f.language,
    f.gender,
    f.minExperience !== null,
    f.availableToday,
  ].filter(Boolean).length;
}
