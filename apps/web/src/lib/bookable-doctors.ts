'use client';

import type { DoctorListItem, DoctorProfile } from '@doqto/shared';
import { useQuery } from '@tanstack/react-query';
import { searchApi } from './api/lazy';
import { env } from './env';
import { visibleSampleDoctors } from './sample-doctors';

/** The pilot city whose doctors the booking screens list. */
export const BOOKING_CITY = 'Bareilly';

/**
 * Doctors a patient can book. With `NEXT_PUBLIC_BOOKING_API` on they are the real, listed doctors
 * from the API (each with its id and clinic, which a booking needs); otherwise the demo examples.
 */
export function useBookableDoctors(opts: { allCities?: boolean } = {}): {
  doctors: DoctorListItem[];
  isPending: boolean;
} {
  const city = opts.allCities ? undefined : BOOKING_CITY;
  const query = useQuery({
    queryKey: ['bookable-doctors', city ?? 'all'],
    queryFn: async ({ signal }) =>
      (await searchApi.searchDoctors(city ? { city, limit: 50 } : { limit: 50 }, signal)).items,
    enabled: env.bookingApi,
    staleTime: 60_000,
  });
  if (!env.bookingApi) {
    return { doctors: visibleSampleDoctors(env.demoMode, process.env.NODE_ENV), isPending: false };
  }
  return { doctors: query.data ?? [], isPending: query.isPending };
}

/** A profile as a list item, so one doctor looked up by id can use the screens built for lists. */
export function profileToListItem(p: DoctorProfile, placeId?: string | null): DoctorListItem {
  // The place the patient chose, when the doctor works there; otherwise their first place.
  const clinic = p.clinics.find((c) => c.id === placeId) ?? p.clinics[0];
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    photoUrl: p.photoUrl,
    specialties: p.specialties,
    experienceYears: p.experienceYears,
    city: p.city,
    consultFee: p.consultFee,
    ratingSummary: p.ratingSummary,
    distanceMeters: null,
    primaryClinic: clinic
      ? { id: clinic.id, name: clinic.name, area: clinic.address.area ?? null }
      : null,
  };
}

/**
 * One doctor, found by their unique id (a slug also works for old links). Booking links carry the
 * id, so the booking screens show exactly that doctor even when several share a name.
 */
export function useDoctorById(
  wanted: string | null,
  placeId?: string | null,
): {
  doctor: DoctorListItem | null;
  /** Everywhere this doctor sees patients (own place and clinics); more than one means choose. */
  places: { id: string; name: string; area: string | null }[];
  isPending: boolean;
} {
  const sample = wanted
    ? (visibleSampleDoctors(env.demoMode, process.env.NODE_ENV).find(
        (d) => d.id === wanted || d.slug === wanted,
      ) ?? null)
    : null;
  const query = useQuery({
    queryKey: ['doctor-by-id', wanted],
    queryFn: ({ signal }) => searchApi.getDoctorBySlug(wanted as string, signal),
    enabled: Boolean(wanted) && (env.bookingApi || !sample),
    staleTime: 60_000,
  });
  if (!wanted) return { doctor: null, places: [], isPending: false };
  if (!env.bookingApi && sample) return { doctor: sample, places: [], isPending: false };
  const profile = query.data ?? null;
  return {
    doctor: profile ? profileToListItem(profile, placeId) : null,
    places:
      profile?.clinics.map((c) => ({ id: c.id, name: c.name, area: c.address.area ?? null })) ?? [],
    isPending: query.isPending,
  };
}
