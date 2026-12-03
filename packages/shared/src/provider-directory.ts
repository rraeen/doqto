/**
 * The Doqto team's list and detail of providers (AD-01 doctors; AD-02 clinics reuses the shared
 * parts). Staff can look, and suspend or restore with a reason. Nothing here carries a patient's
 * name or phone, or anything clinical: bookings are only counted.
 */
import { z } from 'zod';
import { CursorQuerySchema, IsoDateTimeSchema, ObjectIdSchema, pageSchema } from './common';
import { GenderSchema } from './doctors';
import { AppointmentStatusSchema, VerificationStatusSchema } from './enums';
import { SpecialtyKeySchema } from './specialties';
import { FACILITY_TYPES } from './unit-forms';

/** `suspended` wins over the verification status: each provider is in exactly one filter. */
export const PROVIDER_DIRECTORY_STATUSES = ['pending', 'verified', 'rejected', 'suspended'] as const;
export const ProviderDirectoryStatusSchema = z.enum(PROVIDER_DIRECTORY_STATUSES);
export type ProviderDirectoryStatus = z.infer<typeof ProviderDirectoryStatusSchema>;

/** `?q=&status=&cursor=&limit=`. `q` matches the name, the city, or the owner's phone digits. */
export const ProviderDirectoryQuerySchema = CursorQuerySchema.extend({
  q: z.string().trim().max(80).optional(),
  status: ProviderDirectoryStatusSchema.optional(),
}).strict();
export type ProviderDirectoryQuery = z.input<typeof ProviderDirectoryQuerySchema>;

export const PROVIDER_REASON_MIN = 3;
export const PROVIDER_REASON_MAX = 300;

/** `POST .../suspend` and `.../restore`. The reason is audited and emailed to the owner. */
export const ProviderModerationRequestSchema = z
  .object({ reason: z.string().trim().min(PROVIDER_REASON_MIN).max(PROVIDER_REASON_MAX) })
  .strict();
export type ProviderModerationRequest = z.infer<typeof ProviderModerationRequestSchema>;

export const ProviderSuspensionSchema = z
  .object({ reason: z.string(), at: IsoDateTimeSchema, byName: z.string().nullable() })
  .strict();
export type ProviderSuspension = z.infer<typeof ProviderSuspensionSchema>;

const doctorSummary = {
  id: ObjectIdSchema,
  name: z.string(),
  city: z.string().nullable(),
  specialties: z.array(SpecialtyKeySchema),
  /** The provider's own number (never a patient's). */
  ownerPhone: z.string().nullable(),
  verificationStatus: VerificationStatusSchema,
  /** On the public site right now. */
  listed: z.boolean(),
  suspended: z.boolean(),
};

export const PlatformDoctorSummarySchema = z.object(doctorSummary).strict();
export type PlatformDoctorSummary = z.infer<typeof PlatformDoctorSummarySchema>;

/** `GET /platform/doctors`: the doctors in the caller's zones, by name. */
export const PlatformDoctorListSchema = pageSchema(PlatformDoctorSummarySchema).extend({
  total: z.number().int().nonnegative(),
});
export type PlatformDoctorList = z.infer<typeof PlatformDoctorListSchema>;

export const PlatformDoctorPlaceSchema = z
  .object({
    id: ObjectIdSchema,
    name: z.string(),
    addressLine: z.string(),
    city: z.string(),
    pincode: z.string(),
    /** The doctor's own practice (the first place), not a clinic they are linked to. */
    primary: z.boolean(),
  })
  .strict();
export type PlatformDoctorPlace = z.infer<typeof PlatformDoctorPlaceSchema>;

/** `GET /platform/doctors/:id`, and the answer to suspending or restoring. */
export const PlatformDoctorSchema = z
  .object({
    ...doctorSummary,
    slug: z.string(),
    ownerName: z.string().nullable(),
    gender: GenderSchema.nullable(),
    bio: z.string().nullable(),
    languages: z.array(z.string()),
    qualifications: z.array(z.string()),
    experienceYears: z.number().nullable(),
    consultFeePaise: z.number().int().nonnegative().nullable(),
    bookingFeePaise: z.number().int().nonnegative().nullable(),
    registration: z.object({ council: z.string(), number: z.string(), year: z.number().int() }),
    verifiedAt: IsoDateTimeSchema.nullable(),
    verificationNotes: z.string().nullable(),
    joinedAt: IsoDateTimeSchema.nullable(),
    places: z.array(PlatformDoctorPlaceSchema),
    bookings: z
      .object({
        total: z.number().int().nonnegative(),
        /** Not finished yet, today or later. Suspending leaves these as they are. */
        upcoming: z.number().int().nonnegative(),
        byStatus: z.array(
          z.object({ status: AppointmentStatusSchema, count: z.number().int().positive() }),
        ),
      })
      .strict(),
    suspension: ProviderSuspensionSchema.nullable(),
  })
  .strict();
export type PlatformDoctor = z.infer<typeof PlatformDoctorSchema>;

const clinicSummary = {
  /** The hospital or clinic's service (unit) id: it exists before the public listing does. */
  id: ObjectIdSchema,
  name: z.string(),
  city: z.string().nullable(),
  type: z.enum(FACILITY_TYPES).nullable(),
  /** The owner's own number (never a patient's). */
  ownerPhone: z.string().nullable(),
  verificationStatus: VerificationStatusSchema,
  /** On the public site right now. */
  listed: z.boolean(),
  suspended: z.boolean(),
};

export const PlatformClinicSummarySchema = z.object(clinicSummary).strict();
export type PlatformClinicSummary = z.infer<typeof PlatformClinicSummarySchema>;

/** `GET /platform/clinics`: the hospitals and clinics in the caller's zones, by name (AD-02). */
export const PlatformClinicListSchema = pageSchema(PlatformClinicSummarySchema).extend({
  total: z.number().int().nonnegative(),
});
export type PlatformClinicList = z.infer<typeof PlatformClinicListSchema>;

export const PlatformClinicDoctorSchema = z
  .object({
    id: ObjectIdSchema,
    name: z.string(),
    /** What the clinic calls the doctor. */
    title: z.string().nullable(),
    listed: z.boolean(),
  })
  .strict();

/** `GET /platform/clinics/:id`, and the answer to suspending or restoring. */
export const PlatformClinicSchema = z
  .object({
    ...clinicSummary,
    /** Null until there is a public listing (the application was never approved). */
    slug: z.string().nullable(),
    ownerName: z.string().nullable(),
    about: z.string().nullable(),
    phone: z.string().nullable(),
    addressLine: z.string().nullable(),
    state: z.string().nullable(),
    pincode: z.string().nullable(),
    registration: z.object({ authority: z.string().nullable(), number: z.string().nullable() }),
    verifiedAt: IsoDateTimeSchema.nullable(),
    verificationNotes: z.string().nullable(),
    joinedAt: IsoDateTimeSchema.nullable(),
    places: z.array(PlatformDoctorPlaceSchema.omit({ primary: true })),
    /** Doctors with an active link. */
    doctors: z.array(PlatformClinicDoctorSchema),
    /** Bookings at this place, whoever the doctor. */
    bookings: PlatformDoctorSchema.shape.bookings,
    suspension: ProviderSuspensionSchema.nullable(),
  })
  .strict();
export type PlatformClinic = z.infer<typeof PlatformClinicSchema>;
