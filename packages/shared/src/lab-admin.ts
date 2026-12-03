/**
 * Doqto support looks at lab bookings across labs (LB-21). Read only. The patient's name and phone
 * come masked until a team member who may see them asks, and every reveal is logged.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';
import {
  LAB_ONLINE_PAYMENT_STATUSES,
  LabBookingStatusSchema,
  LabCollectionModeSchema,
  LabRefundSchema,
  LabWindowSchema,
} from './labs';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const LAB_ADMIN_REVEAL_FIELDS = ['phone', 'name'] as const;
export const LabAdminRevealFieldSchema = z.enum(LAB_ADMIN_REVEAL_FIELDS);
export type LabAdminRevealField = z.infer<typeof LabAdminRevealFieldSchema>;

/** `GET /platform/lab-bookings?unitId=&status=&day=&cursor=&limit=` (`day`: the booked day). */
export const LabAdminBookingListQuerySchema = z
  .object({
    unitId: ObjectIdSchema.optional(),
    status: LabBookingStatusSchema.optional(),
    day: Day.optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type LabAdminBookingListQuery = z.infer<typeof LabAdminBookingListQuerySchema>;

/** `GET /platform/lab-bookings/:id?reveal=phone` (or `name`). One or both. */
export const LabAdminRevealQuerySchema = z
  .object({
    reveal: z
      .union([LabAdminRevealFieldSchema, z.array(LabAdminRevealFieldSchema).max(2)])
      .optional(),
  })
  .strict();
export type LabAdminRevealQuery = z.infer<typeof LabAdminRevealQuerySchema>;

/** One row. No test names, no address, no note. */
export const LabAdminBookingRowSchema = z
  .object({
    id: ObjectIdSchema,
    code: z.string(),
    status: LabBookingStatusSchema,
    unitId: ObjectIdSchema,
    labName: z.string(),
    patientName: z.string(),
    patientPhone: z.string(),
    mode: LabCollectionModeSchema,
    date: Day,
    window: LabWindowSchema,
    testCount: z.number().int().nonnegative(),
    totalPaise: z.number().int().nonnegative(),
    createdAt: IsoDateTimeSchema,
  })
  .strict();
export type LabAdminBookingRow = z.infer<typeof LabAdminBookingRowSchema>;

export const LabAdminBookingPageSchema = z
  .object({
    items: z.array(LabAdminBookingRowSchema),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    /** The labs the caller may see, for the filter. */
    labs: z.array(z.object({ unitId: ObjectIdSchema, name: z.string() }).strict()),
  })
  .strict();
export type LabAdminBookingPage = z.infer<typeof LabAdminBookingPageSchema>;

export const LabAdminBookingSchema = LabAdminBookingRowSchema.extend({
  labPhone: z.string().nullable(),
  /** Why the lab said no, or why the sample could not be collected. */
  rejectReason: z.string().nullable(),
  reportUploadedAt: IsoDateTimeSchema.nullable(),
  /** The timeline, oldest first. */
  history: z.array(
    z
      .object({
        status: LabBookingStatusSchema,
        at: IsoDateTimeSchema,
        /** The day and window this step replaced. */
        date: z.string().optional(),
        window: LabWindowSchema.optional(),
        note: z.string().optional(),
      })
      .strict(),
  ),
  /** Fields still masked that this caller's role may reveal. */
  revealable: z.array(LabAdminRevealFieldSchema),
  /** The online payment and its refund (LB-35, LB-36); `null` for a booking paid at the lab. */
  onlinePayment: z
    .object({
      status: z.enum(LAB_ONLINE_PAYMENT_STATUSES),
      amountPaise: z.number().int().nonnegative(),
      paidAt: IsoDateTimeSchema.nullable(),
      refund: LabRefundSchema.nullable(),
    })
    .strict()
    .nullable()
    .optional(),
}).strict();
export type LabAdminBooking = z.infer<typeof LabAdminBookingSchema>;
