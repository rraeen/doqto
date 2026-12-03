/**
 * Problems with a lab booking (LB-22). The patient picks one fixed reason within 7 days of the
 * booking being completed or expired; Doqto support closes each with a note, and the lab sees the
 * outcome. A report holds ids, the booking code and the reason only: never a test name, a result
 * or free text from the patient. There is no refund (nothing is paid online).
 */
import { z } from 'zod';
import { CursorQuerySchema, IsoDateTimeSchema, ObjectIdSchema, pageSchema } from './common';

export const LAB_PROBLEM_KINDS = ['late_sample', 'wrong_report', 'poor_service'] as const;
export const LabProblemKindSchema = z.enum(LAB_PROBLEM_KINDS);
export type LabProblemKind = z.infer<typeof LabProblemKindSchema>;

export const LAB_PROBLEM_STATUSES = ['open', 'resolved', 'rejected'] as const;
export const LabProblemStatusSchema = z.enum(LAB_PROBLEM_STATUSES);
export type LabProblemStatus = z.infer<typeof LabProblemStatusSchema>;

export const LAB_PROBLEM_OUTCOMES = ['resolved', 'rejected'] as const;
export type LabProblemOutcome = (typeof LAB_PROBLEM_OUTCOMES)[number];

/** Days after the booking is completed or expired in which a problem can be reported. */
export const LAB_PROBLEM_WINDOW_DAYS = 7;
export const LAB_PROBLEM_NOTE_MIN = 5;
export const LAB_PROBLEM_NOTE_MAX = 500;

/** One report, as the patient, the lab and Doqto support see it. */
export const LabProblemSchema = z
  .object({
    id: ObjectIdSchema,
    bookingId: ObjectIdSchema,
    bookingCode: z.string(),
    unitId: ObjectIdSchema,
    labName: z.string(),
    kind: LabProblemKindSchema,
    status: LabProblemStatusSchema,
    openedAt: IsoDateTimeSchema,
    /** What support wrote when it closed the report; `null` while open. */
    resolutionNote: z.string().nullable(),
    resolvedAt: IsoDateTimeSchema.nullable(),
  })
  .strict();
export type LabProblem = z.infer<typeof LabProblemSchema>;

/** `GET/POST /me/lab-bookings/:id/problems`. */
export const LabBookingProblemsSchema = z
  .object({
    items: z.array(LabProblemSchema),
    /** Last moment a problem can be reported; `null` when it cannot be (too early or too late). */
    reportUntil: IsoDateTimeSchema.nullable(),
  })
  .strict();
export type LabBookingProblems = z.infer<typeof LabBookingProblemsSchema>;

export const ReportLabProblemRequestSchema = z.object({ kind: LabProblemKindSchema }).strict();
export type ReportLabProblemRequest = z.infer<typeof ReportLabProblemRequestSchema>;

/** `GET /console/workspaces/:id/lab/problems`: the lab's own, newest first. */
export const LabProblemListSchema = z.object({ items: z.array(LabProblemSchema) }).strict();
export type LabProblemList = z.infer<typeof LabProblemListSchema>;

/** `GET /platform/lab-problems?status=&cursor=&limit=` (open ones oldest first). */
export const LabProblemListQuerySchema = CursorQuerySchema.extend({
  status: LabProblemStatusSchema.optional(),
}).strict();
export type LabProblemListQuery = z.infer<typeof LabProblemListQuerySchema>;

export const LabProblemPageSchema = pageSchema(LabProblemSchema).extend({
  total: z.number().int().nonnegative(),
});
export type LabProblemPage = z.infer<typeof LabProblemPageSchema>;

/** `POST /platform/lab-problems/:id/resolve`: close an open report, once. */
export const ResolveLabProblemRequestSchema = z
  .object({
    outcome: z.enum(LAB_PROBLEM_OUTCOMES),
    note: z.string().trim().min(LAB_PROBLEM_NOTE_MIN).max(LAB_PROBLEM_NOTE_MAX),
  })
  .strict();
export type ResolveLabProblemRequest = z.infer<typeof ResolveLabProblemRequestSchema>;
