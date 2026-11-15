'use client';

import type { DoctorListItem, FavouriteList } from '@doqto/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { favouritesApi } from '@/lib/api/lazy';
import { useMe } from '@/lib/session';

export const favouritesKey = ['favourites'] as const;

/** The signed-in patient's saved doctors. Signed out, there is nothing to load. */
export function useFavourites() {
  const me = useMe();
  return useQuery({
    queryKey: favouritesKey,
    queryFn: ({ signal }) => favouritesApi.getFavourites(signal),
    enabled: Boolean(me.data),
    staleTime: 60_000,
  });
}

/** Whether this doctor is saved. */
export function useIsSaved(doctorId: string): boolean {
  const { data } = useFavourites();
  return Boolean(data?.items.some((d) => d.id === doctorId));
}

/**
 * Saves or removes a doctor. The heart changes at once and goes back if the server says no. A
 * doctor can be added without their card (from the profile page): then the list is reloaded.
 */
export function useToggleFavourite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ doctor, save }: { doctor: Pick<DoctorListItem, 'id'>; save: boolean }) => {
      if (save) await favouritesApi.saveFavourite(doctor.id);
      else await favouritesApi.removeFavourite(doctor.id);
    },
    onMutate: async ({
      doctor,
      save,
    }: {
      doctor: Pick<DoctorListItem, 'id'> | DoctorListItem;
      save: boolean;
    }) => {
      await qc.cancelQueries({ queryKey: favouritesKey });
      const before = qc.getQueryData<FavouriteList>(favouritesKey);
      if (before) {
        const without = before.items.filter((d) => d.id !== doctor.id);
        const items =
          save && 'slug' in doctor
            ? [doctor as DoctorListItem, ...without]
            : save
              ? before.items
              : without;
        qc.setQueryData<FavouriteList>(favouritesKey, { items });
      }
      return { before };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.before) qc.setQueryData(favouritesKey, ctx.before);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: favouritesKey }),
  });
}
