/**
 * Pharmacy, tax invoices and the GST sales export (contract 6.30.0, PH-63). An invoice is a PDF
 * made on the server for a `delivered` order; the GST export is a CSV of a month's invoices and
 * refund credits. Money is integer paise in the API and rupees with two decimals in the CSV.
 */
import { z } from 'zod';

/** `GET .../pharmacy/gst-export?month=YYYY-MM` (IST months). */
export const PHARMACY_GST_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const PharmacyGstExportQuerySchema = z
  .object({
    month: z.string().regex(PHARMACY_GST_MONTH_REGEX, 'Expected a month like 2026-11'),
  })
  .strict();
export type PharmacyGstExportQuery = z.infer<typeof PharmacyGstExportQuerySchema>;

/** The columns of the GST sales CSV, in order. */
export const PHARMACY_GST_EXPORT_COLUMNS = [
  'Row type',
  'Invoice number',
  'Date',
  'Order number',
  'Shop GSTIN',
  'Buyer state',
  'GST rate %',
  'Taxable value',
  'CGST',
  'SGST',
  'IGST',
  'Total tax',
  'Invoice value',
] as const;

/** `Invoice`: one row per GST rate of an invoice. `Credit`: a refund, negative, in the month it was processed. */
export const PHARMACY_GST_ROW_TYPES = ['Invoice', 'Credit'] as const;

/** At most this many invoices are written (or made) for one month's export. */
export const PHARMACY_GST_EXPORT_MAX_INVOICES = 5000;

/** `PH/<shop code>/<financial year>/<6 digits>`, for example `PH/A1B2C3/2026-27/000123`. */
export const PHARMACY_INVOICE_NUMBER_REGEX = /^PH\/[A-Z0-9]{6}\/\d{4}-\d{2}\/\d{6}$/;
