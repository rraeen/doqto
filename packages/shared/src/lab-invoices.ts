/**
 * Labs, invoices and the lab's revenue view (LB-38). Money is integer paise; days are IST days.
 *
 * **Tax is not confirmed.** An accountant has not yet said how lab tests are taxed, so no rate is
 * built in: the tax percent is a setting (`LAB_INVOICE_TAX_PERCENT`, default none), prices are
 * treated as tax-inclusive when one is set, and every invoice carries `taxStatus:
 * 'pending_accountant'` so the page says so. Invoices are behind `LAB_INVOICES_ENABLED` (off in
 * live, on in demo).
 *
 * **Which bookings get one.** A booking that was paid (online and captured, or a payment the lab
 * recorded at the counter) and whose sample was collected (`sample_collected` or later). An online
 * booking with any refund asked before its invoice was made gets none (the money went back). A
 * refund after the invoice leaves the invoice and its number as they are; the invoice shows the
 * refund and the revenue view takes it off on the day it was processed.
 *
 * **Numbers** are `LI/<lab code>/<financial year>/<6 digit serial>`, gap-free per lab and year: a
 * serial exists only because the invoice carrying it was stored (the pharmacy design, PH-63).
 */
import { z } from 'zod';
import { IST_DATE_REGEX, ObjectIdSchema, PaiseSchema } from './common';
import { LAB_PAYMENT_METHODS, LAB_PAYMENT_MODES } from './labs';

export const LAB_REVENUE_MAX_DAYS = 92;
export const LAB_REVENUE_DEFAULT_DAYS = 30;
/** At most this many invoices are made and listed by one revenue view. */
export const LAB_REVENUE_MAX_INVOICES = 500;
/** The highest tax percent the setting accepts. No rate is assumed; this is only a sanity bound. */
export const LAB_INVOICE_TAX_PERCENT_MAX = 28;

const istDate = z.string().regex(IST_DATE_REGEX, 'Expected YYYY-MM-DD');

/** Whole days from `from` to `to`, both counted. */
export function labRevenueDays(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

/** The tax inside a tax-inclusive amount, rounded to the paisa. `0` when no percent is set. */
export function labTaxIncludedPaise(amountPaise: number, percent: number): number {
  if (!percent) return 0;
  return Math.round((amountPaise * percent) / (100 + percent));
}

/** `GET /console/workspaces/:id/lab/revenue?from=&to=`. `to` defaults to today, `from` to 29 days before. */
export const LabRevenueQuerySchema = z
  .object({ from: istDate.optional(), to: istDate.optional() })
  .strict()
  .superRefine((q, ctx) => {
    if (q.from && q.to) {
      const days = labRevenueDays(q.from, q.to);
      if (days < 1) ctx.addIssue({ code: 'custom', path: ['to'], message: '`to` is before `from`' });
      else if (days > LAB_REVENUE_MAX_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `The range can be at most ${LAB_REVENUE_MAX_DAYS} days`,
        });
      }
    }
  });
export type LabRevenueQuery = z.input<typeof LabRevenueQuerySchema>;

/** One IST day. Positive magnitudes; `netPaise = onlinePaise + atLabPaise - refundsPaise - commissionPaise`. */
export const LabRevenueDaySchema = z.object({
  day: istDate,
  /** Bookings paid that day (online or at the lab). */
  bookings: z.number().int().nonnegative(),
  /** Online payments captured that day (Doqto holds them and pays out by statement). */
  onlinePaise: PaiseSchema,
  /** Payments the lab recorded at the counter that day (the lab already has this money). */
  atLabPaise: PaiseSchema,
  /** Online refunds processed that day. */
  refundsPaise: PaiseSchema,
  /** Doqto's commission on that day's online payments, less what refunds gave back. */
  commissionPaise: z.number().int(),
  netPaise: z.number().int(),
});
export type LabRevenueDay = z.infer<typeof LabRevenueDaySchema>;

/** Tests sold in the range, by the lab's test group, at the prices on the bookings. */
export const LabRevenueGroupSchema = z.object({
  /** `null`: tests in no group (or a group since removed). */
  categoryId: ObjectIdSchema.nullable(),
  name: z.string().nullable(),
  tests: z.number().int().nonnegative(),
  amountPaise: PaiseSchema,
});
export type LabRevenueGroup = z.infer<typeof LabRevenueGroupSchema>;

export const LabInvoiceRowSchema = z.object({
  bookingId: ObjectIdSchema,
  number: z.string(),
  bookingCode: z.string(),
  issuedOn: istDate,
  totalPaise: PaiseSchema,
  refundedPaise: PaiseSchema,
});
export type LabInvoiceRow = z.infer<typeof LabInvoiceRowSchema>;

export const LabRevenueSchema = z.object({
  from: istDate,
  to: istDate,
  days: z.array(LabRevenueDaySchema),
  groups: z.array(LabRevenueGroupSchema),
  totals: LabRevenueDaySchema.omit({ day: true }),
  /** Whether invoices are switched on (`LAB_INVOICES_ENABLED`); `invoices` is empty when not. */
  invoicesEnabled: z.boolean(),
  /** Invoices of the bookings paid in the range, oldest first. */
  invoices: z.array(LabInvoiceRowSchema),
});
export type LabRevenue = z.infer<typeof LabRevenueSchema>;

export const LAB_INVOICE_TAX_STATUSES = ['pending_accountant'] as const;

/**
 * `GET /me/lab-bookings/:id/invoice` (the patient) and
 * `GET /console/workspaces/:id/lab/bookings/:bookingId/invoice` (the lab). The page prints it: the
 * browser makes the PDF, so Hindi prints with the screen's fonts.
 */
export const LabInvoiceSchema = z.object({
  number: z.string(),
  bookingCode: z.string(),
  /** IST day the payment was received. */
  issuedOn: istDate,
  lab: z.object({ name: z.string(), address: z.string(), city: z.string() }),
  patientName: z.string(),
  lines: z.array(z.object({ name: z.string(), pricePaise: PaiseSchema })),
  /** Paid minus the sum of the lines: a discount the lab gave at the counter is negative. */
  adjustmentPaise: z.number().int(),
  /** What was paid, tax included. */
  totalPaise: PaiseSchema,
  paymentMethod: z.enum(LAB_PAYMENT_METHODS),
  /** How it was paid at the lab; `null` for online. */
  paymentMode: z.enum(LAB_PAYMENT_MODES).nullable(),
  /** The setting when the invoice was made; `0` means no tax was charged. */
  taxPercent: z.number().nonnegative(),
  taxPaise: PaiseSchema,
  taxablePaise: PaiseSchema,
  taxStatus: z.enum(LAB_INVOICE_TAX_STATUSES),
  /** A refund processed after the invoice was made. */
  refund: z.object({ amountPaise: PaiseSchema, on: istDate }).nullable(),
});
export type LabInvoice = z.infer<typeof LabInvoiceSchema>;
