/**
 * Doctors working at a Hospital / Clinic (contract 6.20.0, ADR 0009). A link is called an
 * affiliation: the clinic invites a doctor, or a doctor asks to join; the other side accepts; either
 * side can end it. Records are never deleted, so the history stays.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';

export const AFFILIATION_STATUSES = [
  'invited',
  'requested',
  'active',
  'declined',
  'ended',
] as const;
export const AffiliationStatusSchema = z.enum(AFFILIATION_STATUSES);
export type AffiliationStatus = z.infer<typeof AffiliationStatusSchema>;

/** Who started it, and who ended it. */
export const AFFILIATION_SIDES = ['facility', 'doctor'] as const;
export const AffiliationSideSchema = z.enum(AFFILIATION_SIDES);
export type AffiliationSide = z.infer<typeof AffiliationSideSchema>;

/**
 * What the Hospital / Clinic's front desk may do for a doctor at this place, chosen by the doctor:
 * `none` nothing, `view` the day sheet, `queue` also check-in, walk-ins and the queue, `manage`
 * also accept or decline online bookings. Never chat, earnings or the doctor's other places.
 */
export const FRONT_DESK_LEVELS = ['none', 'view', 'queue', 'manage'] as const;
export const FrontDeskLevelSchema = z.enum(FRONT_DESK_LEVELS);
export type FrontDeskLevel = z.infer<typeof FrontDeskLevelSchema>;

/** The most open (invited, requested or active) links one doctor or one clinic can hold. */
export const AFFILIATIONS_OPEN_MAX = 200;
export const AFFILIATION_TITLE_MAX = 60;

export const AffiliationSchema = z.object({
  id: ObjectIdSchema,
  status: AffiliationStatusSchema,
  initiatedBy: AffiliationSideSchema,
  doctor: z.object({
    /** The doctor record (what patients book). */
    id: ObjectIdSchema,
    /** The doctor's own service. */
    unitId: ObjectIdSchema,
    name: z.string(),
    slug: z.string(),
    /** `DR-A1B2C3`: the short ID a clinic can type to invite this doctor. */
    reference: z.string(),
    photoUrl: z.string().nullable(),
    specialties: z.array(z.string()),
  }),
  facility: z.object({
    unitId: ObjectIdSchema,
    name: z.string(),
    slug: z.string().nullable(),
    city: z.string(),
  }),
  /** The place where the doctor sees patients for this link. */
  place: z.object({ id: ObjectIdSchema, name: z.string(), addressLine: z.string() }),
  /** What the clinic calls the doctor, for example "Consultant physician". */
  title: z.string().nullable(),
  consent: z.object({ frontDesk: FrontDeskLevelSchema }),
  createdAt: IsoDateTimeSchema,
  respondedAt: IsoDateTimeSchema.nullable(),
  endedAt: IsoDateTimeSchema.nullable(),
  endedBy: AffiliationSideSchema.nullable(),
});
export type Affiliation = z.infer<typeof AffiliationSchema>;

export const AffiliationListSchema = z.object({
  items: z.array(AffiliationSchema),
  /** Which side the caller is, so the screen knows what it may do. */
  side: AffiliationSideSchema,
});
export type AffiliationList = z.infer<typeof AffiliationListSchema>;

/**
 * `POST /console/workspaces/:id/affiliations`. A clinic names the doctor (the full doctor id or the
 * short `DR-…` ID); a doctor names the clinic (its page address, the slug).
 */
export const CreateAffiliationRequestSchema = z
  .object({
    doctor: z.string().trim().min(6).max(40).optional(),
    facility: z.string().trim().min(2).max(100).optional(),
    title: z.string().trim().min(2).max(AFFILIATION_TITLE_MAX).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.doctor) !== Boolean(v.facility), {
    message: 'Name the doctor (as a clinic) or the clinic (as a doctor), not both',
    path: ['doctor'],
  });
export type CreateAffiliationRequest = z.infer<typeof CreateAffiliationRequestSchema>;

/** The shortest search for someone to link with. */
export const AFFILIATION_SEARCH_MIN = 2;

/**
 * One match in `GET …/affiliations/candidates?q=`: a listed doctor (for a clinic) or a listed
 * Hospital / Clinic (for a doctor). `ref` is what to send back as `doctor` or `facility` when
 * creating the link. `link` says whether a link is already open, and `byYou` who started it.
 */
export const AffiliationCandidateSchema = z.object({
  kind: z.enum(['doctor', 'facility']),
  ref: z.string(),
  name: z.string(),
  photoUrl: z.string().nullable(),
  /** Doctor: the specialties. Hospital / Clinic: empty. */
  specialties: z.array(z.string()),
  /** Doctor: the short `DR-…` ID. Hospital / Clinic: null. */
  reference: z.string().nullable(),
  /** Where: a city, or the area and city. */
  where: z.string(),
  link: z.enum(['none', 'invited', 'requested', 'active']),
  byYou: z.boolean(),
});
export type AffiliationCandidate = z.infer<typeof AffiliationCandidateSchema>;

export const AffiliationCandidateListSchema = z.object({
  items: z.array(AffiliationCandidateSchema),
});
export type AffiliationCandidateList = z.infer<typeof AffiliationCandidateListSchema>;

/** `POST …/affiliations/:id/respond` */
export const AFFILIATION_DECISIONS = ['accept', 'decline'] as const;
export const RespondAffiliationRequestSchema = z
  .object({ decision: z.enum(AFFILIATION_DECISIONS) })
  .strict();
export type RespondAffiliationRequest = z.infer<typeof RespondAffiliationRequestSchema>;

/**
 * `PATCH …/affiliations/:id`. A clinic may change the title; a doctor may change what the front
 * desk can do. Nobody may change the other side's field.
 */
export const UpdateAffiliationRequestSchema = z
  .object({
    title: z.string().trim().min(2).max(AFFILIATION_TITLE_MAX).nullable().optional(),
    frontDesk: FrontDeskLevelSchema.optional(),
  })
  .strict()
  .refine((v) => v.title !== undefined || v.frontDesk !== undefined, {
    message: 'Nothing to change',
    path: ['title'],
  });
export type UpdateAffiliationRequest = z.infer<typeof UpdateAffiliationRequestSchema>;

/** A place where a doctor sees patients: their own, or a Hospital / Clinic they work at. */
export const DoctorPlaceSchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  addressLine: z.string(),
  /** True for the doctor's own practice. */
  own: z.boolean(),
  /** The Hospital / Clinic it belongs to, when it is not the doctor's own. */
  facilityName: z.string().nullable(),
});
export type DoctorPlace = z.infer<typeof DoctorPlaceSchema>;
export const DoctorPlacesSchema = z.object({ items: z.array(DoctorPlaceSchema) });
export type DoctorPlaces = z.infer<typeof DoctorPlacesSchema>;

/** The order of the levels, so "at least `queue`" can be checked. */
export const frontDeskAllows = (granted: FrontDeskLevel, needed: FrontDeskLevel): boolean =>
  FRONT_DESK_LEVELS.indexOf(granted) >= FRONT_DESK_LEVELS.indexOf(needed);
