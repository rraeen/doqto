import { z } from 'zod';
import { IstDateSchema, PaiseSchema } from './common';

/**
 * `GET /platform/reports/totals`. One row per IST day. Counts and money only:
 * no name, phone, address, or order id.
 */
export const PlatformTotalsRowSchema = z
  .object({
    day: IstDateSchema,
    orderCount: z.number().int().nonnegative(),
    revenuePaise: PaiseSchema,
    /** Mean minutes from dispatch to delivery. `null` when nothing was delivered that day. */
    averageDeliveryMinutes: z.number().int().nonnegative().nullable(),
    /** Mean minutes from placed to accepted. `null` when nothing was accepted that day. */
    averageApprovalMinutes: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type PlatformTotalsRow = z.infer<typeof PlatformTotalsRowSchema>;

export const PlatformTotalsSchema = z.object({ items: z.array(PlatformTotalsRowSchema) }).strict();
export type PlatformTotals = z.infer<typeof PlatformTotalsSchema>;

/**
 * `GET /platform/reports/zones`. One row per zone. Counts and money only: no name, phone,
 * address, or order id. `zoneId` `none` is shops that are not in a zone; `zoneName` is then empty.
 */
export const PlatformZoneTotalsRowSchema = z
  .object({
    zoneId: z.string(),
    zoneName: z.string(),
    orderCount: z.number().int().nonnegative(),
    revenuePaise: PaiseSchema,
    averageDeliveryMinutes: z.number().int().nonnegative().nullable(),
    averageApprovalMinutes: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type PlatformZoneTotalsRow = z.infer<typeof PlatformZoneTotalsRowSchema>;

export const PlatformZoneTotalsSchema = z
  .object({ items: z.array(PlatformZoneTotalsRowSchema) })
  .strict();
export type PlatformZoneTotals = z.infer<typeof PlatformZoneTotalsSchema>;
