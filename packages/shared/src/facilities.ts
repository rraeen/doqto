/**
 * The public side of a Hospital / Clinic (6.19.0): the list and search, and the clinic page with
 * the doctors who work there. Only listed, approved facilities are ever returned.
 */
import { z } from 'zod';
import { ClinicSchema } from './clinics';
import { CursorQuerySchema, ObjectIdSchema, pageSchema } from './common';
import { DoctorListItemSchema } from './doctors';
import { LabListItemSchema } from './labs';
import { FACILITY_TYPES } from './unit-forms';

export const FacilityListItemSchema = z.object({
  id: ObjectIdSchema,
  slug: z.string(),
  name: z.string(),
  type: z.enum(FACILITY_TYPES),
  city: z.string(),
  state: z.string(),
  /** The street line and the area, as one short line for the card. */
  addressLine: z.string(),
  photoUrl: z.string().url().nullable(),
  phone: z.string().nullable(),
  /** Doctors who work here and are listed. */
  doctorCount: z.number().int().nonnegative(),
});
export type FacilityListItem = z.infer<typeof FacilityListItemSchema>;

/** A doctor on the clinic page: the usual card, and the title the clinic gave them. */
export const FacilityDoctorSchema = DoctorListItemSchema.extend({
  title: z.string().nullable(),
});
export type FacilityDoctor = z.infer<typeof FacilityDoctorSchema>;

export const FacilityProfileSchema = FacilityListItemSchema.extend({
  about: z.string().nullable(),
  /** Where patients are seen. One place for now; a facility can own several later. */
  places: z.array(ClinicSchema),
  doctors: z.array(FacilityDoctorSchema),
});
export type FacilityProfile = z.infer<typeof FacilityProfileSchema>;

/** `GET /facilities` */
export const FacilitySearchQuerySchema = CursorQuerySchema.extend({
  city: z.string().trim().min(1).max(80).optional(),
  /** Free text: the name, the type, the area, street, city, state or PIN code. */
  q: z.string().trim().min(2).max(60).optional(),
}).strict();
export type FacilitySearchQuery = z.input<typeof FacilitySearchQuerySchema>;

export const FacilityPageSchema = pageSchema(FacilityListItemSchema).extend({
  total: z.number().int().nonnegative(),
});
export type FacilityPage = z.infer<typeof FacilityPageSchema>;

/** `GET /search?q=`: one box, three groups. */
export const SearchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(60),
    city: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type SearchQuery = z.input<typeof SearchQuerySchema>;

export const SEARCH_GROUP_MAX = 12;
/** `GET /search?q=`: hospitals and clinics, doctors, and labs. */
export const SearchResponseSchema = z.object({
  facilities: z.array(FacilityListItemSchema),
  doctors: z.array(DoctorListItemSchema),
  labs: z.array(LabListItemSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;
