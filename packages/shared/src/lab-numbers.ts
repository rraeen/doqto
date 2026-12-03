/** How well each lab and zone answers its bookings (LB-24). Counts and minutes only. */
import { z } from 'zod';
import { ObjectIdSchema } from './common';

const Count = z.number().int().nonnegative();

const numbers = {
  /** Bookings that reached the lab. One waiting for, or never given, its online payment is left out. */
  bookingCount: Count,
  /** Mean minutes from a request to the lab accepting or rejecting it. `null` when none was answered. */
  averageAnswerMinutes: Count.nullable(),
  expiredCount: Count,
  /** `expiredCount` as a share of `bookingCount`, 0 to 100. `null` when there are no bookings. */
  expiredPercent: Count.max(100).nullable(),
};

/** `zoneId` `none` is labs that are not in a zone; `zoneName` is then empty. */
const zone = { zoneId: z.string(), zoneName: z.string() };

export const LabNumbersLabRowSchema = z
  .object({ unitId: ObjectIdSchema, labName: z.string(), ...zone, ...numbers })
  .strict();
export type LabNumbersLabRow = z.infer<typeof LabNumbersLabRowSchema>;

export const LabNumbersZoneRowSchema = z.object({ ...zone, ...numbers }).strict();
export type LabNumbersZoneRow = z.infer<typeof LabNumbersZoneRowSchema>;

/** `GET /platform/reports/labs`: the labs in the caller's zones, and the same numbers by zone. */
export const LabNumbersSchema = z
  .object({ labs: z.array(LabNumbersLabRowSchema), zones: z.array(LabNumbersZoneRowSchema) })
  .strict();
export type LabNumbers = z.infer<typeof LabNumbersSchema>;
