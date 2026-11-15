/**
 * Doctors a patient has saved (contract 6.22.0). Private to the patient: nobody else, including
 * the doctor, can see who saved them, and a count of saves is never shown or used for ranking.
 */
import { z } from 'zod';
import { DoctorListItemSchema } from './doctors';

/** The most doctors one patient can save. */
export const FAVOURITES_MAX = 100;

/** `GET /me/favourites`: the saved doctors who are still listed, newest saved first. */
export const FavouriteListSchema = z.object({
  items: z.array(DoctorListItemSchema),
});
export type FavouriteList = z.infer<typeof FavouriteListSchema>;
