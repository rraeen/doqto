/**
 * Doctor bookings for the Doqto team (AD-03). The patient's name and phone come masked until a team
 * member who may see them asks, and every reveal is logged. No visit code, visit reason, free-text
 * note or gateway reference is ever sent.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema, PaiseSchema } from './common';
import { AppointmentSourceSchema, AppointmentStatusSchema, PaymentStatusSchema } from './enums';
import { LabAdminRevealFieldSchema } from './lab-admin';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `GET /platform/bookings?doctorId=&status=&day=&cursor=&limit=` (`day`: the visit day). */
export const AdminBookingListQuerySchema = z
  .object({
    doctorId: ObjectIdSchema.optional(),
    status: AppointmentStatusSchema.optional(),
    day: Day.optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type AdminBookingListQuery = z.infer<typeof AdminBookingListQuerySchema>;

export const AdminBookingRowSchema = z
  .object({
    id: ObjectIdSchema,
    status: AppointmentStatusSchema,
    /** The visit's IST day. */
    date: Day,
    slotStart: IsoDateTimeSchema.nullable(),
    source: AppointmentSourceSchema,
    doctorName: z.string(),
    clinicName: z.string(),
    patientName: z.string(),
    patientPhone: z.string(),
    bookingFeePaise: PaiseSchema,
    isDemo: z.boolean(),
  })
  .strict();
export type AdminBookingRow = z.infer<typeof AdminBookingRowSchema>;

/** Latest visit day first. */
export const AdminBookingPageSchema = z
  .object({
    items: z.array(AdminBookingRowSchema),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    /** The doctors with bookings the caller may see, for the filter. */
    doctors: z.array(z.object({ id: ObjectIdSchema, name: z.string() }).strict()),
  })
  .strict();
export type AdminBookingPage = z.infer<typeof AdminBookingPageSchema>;

export const ADMIN_BOOKING_ACTORS = ['patient', 'doqto', 'staff', 'system'] as const;

export const AdminBookingSchema = AdminBookingRowSchema.extend({
  createdAt: IsoDateTimeSchema,
  /** The timeline, oldest first. */
  history: z.array(
    z
      .object({
        status: AppointmentStatusSchema,
        at: IsoDateTimeSchema,
        actor: z.enum(ADMIN_BOOKING_ACTORS),
      })
      .strict(),
  ),
  /** The booking-fee payment; `null` when nothing was ever started. */
  payment: z
    .object({
      /** For the payments screen; `null` when this caller may not open it. */
      id: ObjectIdSchema.nullable(),
      status: PaymentStatusSchema,
      /** A refund is due and the gateway has not accepted it yet. */
      owed: z.boolean(),
      amountPaise: PaiseSchema,
      refund: z.object({ amountPaise: PaiseSchema, at: IsoDateTimeSchema }).strict().nullable(),
    })
    .strict()
    .nullable(),
  /** Fields still masked that this caller's role may reveal. */
  revealable: z.array(LabAdminRevealFieldSchema),
  /** This caller may cancel it (or finish a cancel whose refund never started). */
  cancellable: z.boolean(),
}).strict();
export type AdminBooking = z.infer<typeof AdminBookingSchema>;

/** `POST /platform/bookings/:id/cancel`. The refund is always the full fee paid. */
export const AdminBookingCancelRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(200) })
  .strict();
export type AdminBookingCancelRequest = z.infer<typeof AdminBookingCancelRequestSchema>;

export const AdminBookingCancelResultSchema = z
  .object({
    /** `already_cancelled`: an earlier press cancelled it; nothing is ever refunded twice. */
    outcome: z.enum(['cancelled', 'already_cancelled']),
    /** `none`: no fee was paid. `owed`: not accepted by the gateway yet; it will be retried. */
    refund: z.enum(['none', 'refunded', 'pending', 'owed']),
    /** A message to the patient is queued or sent. `false`: the team has to call them. */
    patientTold: z.boolean(),
    booking: AdminBookingSchema,
  })
  .strict();
export type AdminBookingCancelResult = z.infer<typeof AdminBookingCancelResultSchema>;
