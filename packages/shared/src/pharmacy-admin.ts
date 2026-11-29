/**
 * Pharmacy, admin side (contract 6.26.0, PH-23): the Doqto team looks at the pharmacies, their
 * licence details and their products, and can take any product off the site with a reason (and
 * put it back). The application review itself (`/platform/applications`) is unchanged: it
 * already shows the drug licence, the pharmacist registration, GST and address from the form.
 *
 * ADR 0011: the shop is told that a product was hidden, but never in a message that names a
 * medicine; the reason is shown to the shop in its console product list.
 */
import { z } from 'zod';
import {
  CursorQuerySchema,
  IsoDateTimeSchema,
  ObjectIdSchema,
  PaiseSchema,
  pageSchema,
} from './common';
import { UnitStatusSchema } from './console-auth';
import { PharmacyProductFormSchema, PharmacySuspensionSchema } from './pharmacy';
import { PharmacyStockStatusSchema } from './pharmacy-public';

export const PHARMACY_HIDE_REASON_MIN = 5;
export const PHARMACY_HIDE_REASON_MAX = 300;

/** One pharmacy in the admin list. */
export const AdminPharmacySummarySchema = z.object({
  /** The pharmacy service (unit) id: what `/platform/applications/:id` and every route here take. */
  unitId: ObjectIdSchema,
  name: z.string(),
  city: z.string().nullable(),
  /** The application status. */
  status: UnitStatusSchema,
  /** On the patient site right now. */
  listed: z.boolean(),
  /** The shop page address, once published. */
  slug: z.string().nullable(),
  licenceNumber: z.string().nullable(),
  productCount: z.number().int().nonnegative(),
  /** Products the Doqto team has hidden. */
  hiddenCount: z.number().int().nonnegative(),
  /** Doqto suspended the shop (PH-64). */
  suspended: z.boolean().optional(),
});
export type AdminPharmacySummary = z.infer<typeof AdminPharmacySummarySchema>;

/** `GET /platform/pharmacies?status=` */
export const AdminPharmacyListSchema = z.object({ items: z.array(AdminPharmacySummarySchema) });
export type AdminPharmacyList = z.infer<typeof AdminPharmacyListSchema>;

/** `GET /platform/pharmacies/:unitId`: the published shop with what the reviewer checks. */
export const AdminPharmacyDetailSchema = AdminPharmacySummarySchema.extend({
  addressLine: z.string().nullable(),
  pincode: z.string().nullable(),
  state: z.string().nullable(),
  gstNumber: z.string().nullable(),
  licenceDocumentUrl: z.string().nullable(),
  /** From the application form. */
  pharmacistName: z.string().nullable(),
  pharmacistRegistrationNumber: z.string().nullable(),
  /** The drug licence's end date (`YYYY-MM-DD`) from the application. */
  licenceValidUntil: z.string().nullable(),
  /** The commission now, in percent (PH-64). */
  commissionPercent: z.number().min(0).max(100).optional(),
  suspension: PharmacySuspensionSchema.nullable().optional(),
});
export type AdminPharmacyDetail = z.infer<typeof AdminPharmacyDetailSchema>;

export const AdminPharmacyProductSchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  brand: z.string().nullable(),
  generic: z.string().nullable(),
  form: PharmacyProductFormSchema,
  mrpPaise: PaiseSchema,
  pricePaise: PaiseSchema,
  prescriptionRequired: z.boolean(),
  stockStatus: PharmacyStockStatusSchema,
  /** Shown to patients (active and not hidden by Doqto). */
  visible: z.boolean(),
  /** Set when the Doqto team hid it. */
  hidden: z
    .object({ reason: z.string(), at: IsoDateTimeSchema, byName: z.string().nullable() })
    .nullable(),
});
export type AdminPharmacyProduct = z.infer<typeof AdminPharmacyProductSchema>;

/** `GET /platform/pharmacies/:unitId/products?q=&hidden=&cursor=&limit=` */
export const AdminPharmacyProductsQuerySchema = CursorQuerySchema.extend({
  q: z.string().trim().min(1).max(80).optional(),
  /** `true` or absent: only the products Doqto hid. */
  hidden: z
    .enum(['true'])
    .transform(() => true)
    .optional(),
}).strict();
export type AdminPharmacyProductsQuery = z.input<typeof AdminPharmacyProductsQuerySchema>;

export const AdminPharmacyProductPageSchema = pageSchema(AdminPharmacyProductSchema).extend({
  total: z.number().int().nonnegative(),
});
export type AdminPharmacyProductPage = z.infer<typeof AdminPharmacyProductPageSchema>;

/**
 * `POST /platform/pharmacies/:unitId/products/:productId/hide`. The reason is required, is kept
 * in the audit log and shown to the shop. Do not name a medicine in it that the shop did not
 * already list; it is shown only to the shop. `DELETE` on the same path puts the product back.
 */
export const HidePharmacyProductRequestSchema = z
  .object({
    reason: z.string().trim().min(PHARMACY_HIDE_REASON_MIN).max(PHARMACY_HIDE_REASON_MAX),
  })
  .strict();
export type HidePharmacyProductRequest = z.infer<typeof HidePharmacyProductRequestSchema>;
