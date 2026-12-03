/**
 * Doqto hides a lab, or one test, from the public pages, with a reason (LB-23), and can put it
 * back, again with a reason. The lab sees what is hidden and why; its own edits do not change it.
 */
import { z } from 'zod';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';

/** `POST .../hide` and `.../unhide`, for a lab or one test. The reason is emailed to the lab. */
export const LabModerationRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(300) })
  .strict();
export type LabModerationRequest = z.infer<typeof LabModerationRequestSchema>;

/** What the lab is told. */
export const LabHiddenNoteSchema = z
  .object({ reason: z.string(), at: IsoDateTimeSchema })
  .strict();
export type LabHiddenNote = z.infer<typeof LabHiddenNoteSchema>;

const AdminLabHiddenSchema = LabHiddenNoteSchema.extend({
  byName: z.string().nullable(),
}).strict();

const listing = {
  unitId: ObjectIdSchema,
  name: z.string(),
  city: z.string(),
  /** False while the application is not approved, whatever `hidden` says. */
  listed: z.boolean(),
  hidden: AdminLabHiddenSchema.nullable(),
};

/** `GET /platform/labs`: the labs in the caller's zones. */
export const AdminLabListingListSchema = z
  .object({
    items: z.array(
      z.object({ ...listing, hiddenTestCount: z.number().int().nonnegative() }).strict(),
    ),
  })
  .strict();
export type AdminLabListingList = z.infer<typeof AdminLabListingListSchema>;

export const AdminLabListingTestSchema = z
  .object({
    id: ObjectIdSchema,
    name: z.string(),
    pricePaise: z.number().int().nonnegative(),
    /** The lab's own switch. */
    active: z.boolean(),
    hidden: AdminLabHiddenSchema.nullable(),
  })
  .strict();
export type AdminLabListingTest = z.infer<typeof AdminLabListingTestSchema>;

/** `GET /platform/labs/:unitId`, and the answer to hiding or showing the lab or one test. */
export const AdminLabListingSchema = z
  .object({ ...listing, address: z.string(), tests: z.array(AdminLabListingTestSchema) })
  .strict();
export type AdminLabListing = z.infer<typeof AdminLabListingSchema>;

/** `GET /console/workspaces/:id/lab/visibility`: what Doqto has hidden of this lab. */
export const LabVisibilitySchema = z
  .object({
    hidden: LabHiddenNoteSchema.nullable(),
    hiddenTests: z.array(
      LabHiddenNoteSchema.extend({ testId: ObjectIdSchema, name: z.string() }).strict(),
    ),
  })
  .strict();
export type LabVisibility = z.infer<typeof LabVisibilitySchema>;
