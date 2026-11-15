import { ENDPOINTS, FavouriteListSchema, type FavouriteList } from '@doqto/shared';
import { z } from 'zod';
import { apiRequest } from './client';

const NoContent = z.undefined();

/** The doctors the patient saved, newest first. */
export function getFavourites(signal?: AbortSignal): Promise<FavouriteList> {
  return apiRequest(ENDPOINTS.myFavourites, { schema: FavouriteListSchema, signal });
}

/** Saves a doctor. Safe to repeat. */
export function saveFavourite(doctorId: string): Promise<void> {
  return apiRequest(ENDPOINTS.myFavourite(doctorId), { method: 'PUT', schema: NoContent });
}

/** Removes a saved doctor. Safe to repeat. */
export function removeFavourite(doctorId: string): Promise<void> {
  return apiRequest(ENDPOINTS.myFavourite(doctorId), { method: 'DELETE', schema: NoContent });
}
