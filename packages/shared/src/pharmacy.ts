/**
 * Pharmacy, phase 1 (contract v1, PH-10): the shop's side in the console. A shop profile with
 * hours and delivery settings, product categories, products with stock, and stock adjustments.
 * Money is an integer number of paise everywhere. Stock changes only on the server.
 * Phase 1 to 4 sell over-the-counter items only; a prescription-only product may be listed
 * (`prescriptionRequired: true`) but cannot be bought online yet.
 */
import { z } from 'zod';
import {
  CursorQuerySchema,
  GeoPointSchema,
  IsoDateTimeSchema,
  IstDateSchema,
  ObjectIdSchema,
  PaiseSchema,
  PhoneSchema,
  TimeOfDaySchema,
  pageSchema,
} from './common';

// ---- Limits and constants ------------------------------------------------------------------

export const PHARMACY_PINCODE_REGEX = /^[1-9]\d{5}$/;
export const PHARMACY_GST_NUMBER_REGEX = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PHARMACY_HSN_REGEX = /^\d{4}(\d{2}(\d{2})?)?$/;

export const PHARMACY_HOURS_MAX = 28;
export const PHARMACY_PINCODES_MAX = 200;
export const PHARMACY_RADIUS_KM_MAX = 50;
export const PHARMACY_ETA_MINUTES_MAX = 10_080;
/** The most a fee, minimum order or free-delivery threshold can be, in paise (Rs 1,00,000). */
export const PHARMACY_AMOUNT_MAX_PAISE = 10_000_000;
export const PHARMACY_PRODUCT_PRICE_MAX_PAISE = 10_000_000;
export const PHARMACY_CATEGORIES_MAX = 50;
export const PHARMACY_PRODUCT_IMAGES_MAX = 5;
export const PHARMACY_BATCHES_MAX = 20;
export const PHARMACY_STOCK_MAX = 1_000_000;
/** The most one adjustment can add or remove. */
export const PHARMACY_STOCK_DELTA_MAX = 100_000;
export const PHARMACY_IMPORT_ROWS_MAX = 1000;
export const PHARMACY_IMPORT_FILE_MAX_BYTES = 2 * 1024 * 1024;

/** The categories every new shop starts with (created when the shop is published). */
export const PHARMACY_DEFAULT_CATEGORIES = [
  'Pain relief',
  'Cold and cough',
  'Vitamins',
  'Diabetes care',
  'Baby care',
  'Personal care',
  'Devices',
  'Ayurveda',
] as const;

/** GST slabs for medicines and health products in India. */
export const PHARMACY_GST_PERCENTS = [0, 5, 12, 18, 28] as const;
export const PharmacyGstPercentSchema = z.union([
  z.literal(0),
  z.literal(5),
  z.literal(12),
  z.literal(18),
  z.literal(28),
]);
export type PharmacyGstPercent = z.infer<typeof PharmacyGstPercentSchema>;

export const PHARMACY_PRODUCT_FORMS = [
  'tablet',
  'capsule',
  'syrup',
  'injection',
  'ointment',
  'cream',
  'gel',
  'drops',
  'inhaler',
  'powder',
  'device',
  'other',
] as const;
export const PharmacyProductFormSchema = z.enum(PHARMACY_PRODUCT_FORMS);
export type PharmacyProductForm = z.infer<typeof PharmacyProductFormSchema>;

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// ---- Shop: hours, delivery, profile --------------------------------------------------------

/** One opening session. `day`: 0 is Sunday. A day with no session is closed. Same-day only. */
export const PharmacyHoursBlockSchema = z
  .object({
    day: z.number().int().min(0).max(6),
    start: TimeOfDaySchema,
    end: TimeOfDaySchema,
  })
  .refine((b) => minutesOf(b.end) > minutesOf(b.start), {
    message: 'end must be after start',
    path: ['end'],
  });
export type PharmacyHoursBlock = z.infer<typeof PharmacyHoursBlockSchema>;

/** True when two sessions on the same day overlap (touching ends are fine). */
export function pharmacyHoursOverlap(hours: readonly PharmacyHoursBlock[]): boolean {
  for (let day = 0; day < 7; day += 1) {
    const sorted = hours
      .filter((b) => b.day === day)
      .sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
    if (sorted.some((b, i) => i > 0 && minutesOf(b.start) < minutesOf(sorted[i - 1]!.end))) {
      return true;
    }
  }
  return false;
}

export const PharmacyHoursSchema = z
  .array(PharmacyHoursBlockSchema)
  .max(PHARMACY_HOURS_MAX)
  .refine((h) => !pharmacyHoursOverlap(h), { message: 'Opening hours must not overlap' });
export type PharmacyHours = z.infer<typeof PharmacyHoursSchema>;

export const PharmacyPincodeSchema = z
  .string()
  .regex(PHARMACY_PINCODE_REGEX, 'Expected a 6-digit PIN code');

/** Where the shop delivers: a list of PIN codes, or a radius around the shop's map pin. */
export const PharmacyDeliveryAreaSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pincodes'),
    pincodes: z
      .array(PharmacyPincodeSchema)
      .min(1)
      .max(PHARMACY_PINCODES_MAX)
      .refine((p) => new Set(p).size === p.length, { message: 'PIN codes must not repeat' }),
  }),
  z.object({
    type: z.literal('radius'),
    radiusKm: z.number().positive().max(PHARMACY_RADIUS_KM_MAX),
  }),
]);
export type PharmacyDeliveryArea = z.infer<typeof PharmacyDeliveryAreaSchema>;

export const PharmacyDeliverySettingsSchema = z.object({
  /** Delivery on or off. When off, the other fields are kept but not used. */
  enabled: z.boolean(),
  area: PharmacyDeliveryAreaSchema,
  feePaise: PaiseSchema.max(PHARMACY_AMOUNT_MAX_PAISE),
  /** Delivery is free when the items come to at least this much; `null` = never free. */
  freeAbovePaise: PaiseSchema.max(PHARMACY_AMOUNT_MAX_PAISE).nullable(),
  minOrderPaise: PaiseSchema.max(PHARMACY_AMOUNT_MAX_PAISE),
  /** The usual time from accepting an order to the door, in minutes. */
  etaMinutes: z.number().int().min(5).max(PHARMACY_ETA_MINUTES_MAX),
  /** Orders placed after this IST time go out the next day; `null` = no cut-off. */
  cutoffTime: TimeOfDaySchema.nullable(),
});
export type PharmacyDeliverySettings = z.infer<typeof PharmacyDeliverySettingsSchema>;

/**
 * Delivery settings as read back. A shop made from an application starts with no PIN codes (its
 * address had none), so reading accepts an empty list; saving (above) still needs at least one.
 */
const PharmacyDeliverySettingsReadSchema = PharmacyDeliverySettingsSchema.extend({
  area: z.discriminatedUnion('type', [
    z.object({ type: z.literal('pincodes'), pincodes: z.array(z.string()) }),
    z.object({ type: z.literal('radius'), radiusKm: z.number() }),
  ]),
});

const shopProfileFields = {
  name: z.string().trim().min(2).max(120),
  logoUrl: z.string().url().max(500).nullable(),
  phone: PhoneSchema,
  about: z.string().trim().max(500).nullable(),
  addressLine: z.string().trim().min(5).max(200),
  area: z.string().trim().max(80).nullable(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: PharmacyPincodeSchema,
  /** The map pin (`[lng, lat]`). Needed for a radius delivery area and for "near me". */
  location: GeoPointSchema.nullable(),
  gstNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PHARMACY_GST_NUMBER_REGEX, 'Expected a 15-character GST number')
    .nullable(),
};

/** The drug licence the shop was approved with. The document is uploaded in the console. */
export const PharmacyLicenceSchema = z.object({
  number: z.string(),
  documentUrl: z.string().nullable(),
});
export type PharmacyLicence = z.infer<typeof PharmacyLicenceSchema>;

/** Set while Doqto has suspended the shop: not listed, no new orders, open orders finish (PH-64). */
export const PharmacySuspensionSchema = z.object({ at: IsoDateTimeSchema, reason: z.string() });
export type PharmacySuspension = z.infer<typeof PharmacySuspensionSchema>;

/** `GET /console/workspaces/:id/pharmacy/shop` */
export const PharmacyShopSchema = z.object({
  id: ObjectIdSchema,
  /** The approved pharmacy unit (the service) this shop belongs to. */
  unitId: ObjectIdSchema,
  /** The shop's page address. Never changes after it is created. */
  slug: z.string(),
  name: shopProfileFields.name,
  logoUrl: shopProfileFields.logoUrl,
  // A shop made from an application has no state or pincode (and maybe no phone) until the owner
  // completes the profile, so reading must accept them empty; saving (below) still requires them.
  phone: z.string(),
  about: shopProfileFields.about,
  addressLine: shopProfileFields.addressLine,
  area: shopProfileFields.area,
  city: shopProfileFields.city,
  state: z.string(),
  pincode: z.string(),
  location: shopProfileFields.location,
  gstNumber: z.string().nullable(),
  licence: PharmacyLicenceSchema,
  hours: PharmacyHoursSchema,
  delivery: PharmacyDeliverySettingsReadSchema,
  pickupEnabled: z.boolean(),
  codEnabled: z.boolean(),
  /** The open / closed toggle. A closed shop takes no new orders whatever the hours say. */
  isOpen: z.boolean(),
  /** Read-only here: set by Doqto. */
  commissionPercent: z.number().min(0).max(100),
  /** `null` or absent unless Doqto suspended the shop (PH-64). */
  suspension: PharmacySuspensionSchema.nullable().optional(),
  updatedAt: IsoDateTimeSchema,
});
export type PharmacyShop = z.infer<typeof PharmacyShopSchema>;

/**
 * `PUT /console/workspaces/:id/pharmacy/shop` replaces the profile, hours, delivery and
 * ways to receive an order. The licence number, slug, commission and `isOpen` are not here.
 * A radius delivery area needs a map pin; the shop must offer delivery or pickup.
 */
export const PutPharmacyShopRequestSchema = z
  .object({
    ...shopProfileFields,
    hours: PharmacyHoursSchema,
    delivery: PharmacyDeliverySettingsSchema,
    pickupEnabled: z.boolean(),
    codEnabled: z.boolean(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.delivery.enabled && v.delivery.area.type === 'radius' && v.location === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['location'],
        message: 'Set the shop on the map to deliver by radius',
      });
    }
    if (!v.delivery.enabled && !v.pickupEnabled) {
      ctx.addIssue({
        code: 'custom',
        path: ['pickupEnabled'],
        message: 'Turn on delivery or pickup',
      });
    }
  });
export type PutPharmacyShopRequest = z.infer<typeof PutPharmacyShopRequestSchema>;

/** `PUT /console/workspaces/:id/pharmacy/shop/open` */
export const SetPharmacyOpenRequestSchema = z.object({ isOpen: z.boolean() }).strict();
export type SetPharmacyOpenRequest = z.infer<typeof SetPharmacyOpenRequestSchema>;

// ---- Categories ----------------------------------------------------------------------------

export const PharmacyCategorySchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  slug: z.string(),
  /** 0-based position in the shop's list. */
  order: z.number().int().nonnegative(),
  active: z.boolean(),
  productCount: z.number().int().nonnegative(),
});
export type PharmacyCategory = z.infer<typeof PharmacyCategorySchema>;

const categoryName = z.string().trim().min(2).max(60);

/** `POST /console/workspaces/:id/pharmacy/categories` (added at the end of the list) */
export const CreatePharmacyCategoryRequestSchema = z
  .object({ name: categoryName, active: z.boolean().optional() })
  .strict();
export type CreatePharmacyCategoryRequest = z.infer<typeof CreatePharmacyCategoryRequestSchema>;

/** `PATCH /console/workspaces/:id/pharmacy/categories/:categoryId`: rename or hide. */
export const UpdatePharmacyCategoryRequestSchema = z
  .object({ name: categoryName.optional(), active: z.boolean().optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.active !== undefined, {
    message: 'Send a name or active',
  });
export type UpdatePharmacyCategoryRequest = z.infer<typeof UpdatePharmacyCategoryRequestSchema>;

/** `PUT /console/workspaces/:id/pharmacy/categories/order`: every category id, in the new order. */
export const ReorderPharmacyCategoriesRequestSchema = z
  .object({
    ids: z
      .array(ObjectIdSchema)
      .min(1)
      .max(PHARMACY_CATEGORIES_MAX)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'Ids must not repeat' }),
  })
  .strict();
export type ReorderPharmacyCategoriesRequest = z.infer<
  typeof ReorderPharmacyCategoriesRequestSchema
>;

export const PharmacyCategoryListSchema = z.object({ items: z.array(PharmacyCategorySchema) });
export type PharmacyCategoryList = z.infer<typeof PharmacyCategoryListSchema>;

// ---- Products ------------------------------------------------------------------------------

/** An optional batch with its expiry (a day, IST). */
export const PharmacyBatchSchema = z.object({
  batchNo: z.string().trim().min(1).max(40),
  expiry: IstDateSchema,
  qty: z.number().int().min(0).max(PHARMACY_STOCK_MAX),
});
export type PharmacyBatch = z.infer<typeof PharmacyBatchSchema>;

const optionalText = (max: number) => z.string().trim().max(max).nullable();

const productFields = {
  /** The shop's own code. Used to match rows when a CSV is imported again. */
  sku: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, dot, dash and underscore only')
    .nullable(),
  categoryId: ObjectIdSchema.nullable(),
  name: z.string().trim().min(2).max(160),
  brand: optionalText(80),
  /** Generic name or salt, for example "Paracetamol". */
  generic: optionalText(160),
  /** For example "500 mg". */
  strength: optionalText(40),
  form: PharmacyProductFormSchema,
  /** For example "Strip of 15". */
  packSize: optionalText(60),
  description: optionalText(2000),
  mrpPaise: PaiseSchema.min(1).max(PHARMACY_PRODUCT_PRICE_MAX_PAISE),
  /** The selling price. At most the MRP. */
  pricePaise: PaiseSchema.min(1).max(PHARMACY_PRODUCT_PRICE_MAX_PAISE),
  gstPercent: PharmacyGstPercentSchema,
  hsn: z
    .string()
    .trim()
    .regex(PHARMACY_HSN_REGEX, 'Expected a 4, 6 or 8 digit HSN code')
    .nullable(),
  /** Prescription-only items are listed but cannot be bought online yet. */
  prescriptionRequired: z.boolean(),
  /** Alert when the stock is at or below this. */
  lowStockAt: z.number().int().min(0).max(PHARMACY_STOCK_MAX),
  batches: z.array(PharmacyBatchSchema).max(PHARMACY_BATCHES_MAX),
  /** Hidden products are not shown to patients. */
  active: z.boolean(),
};

const priceNotAboveMrp = {
  message: 'The selling price cannot be more than the MRP',
  path: ['pricePaise'],
};

/** Stock count on the shelf. Never below 0. */
const stockCount = z.number().int().min(0).max(PHARMACY_STOCK_MAX);

export const PharmacyProductSchema = z.object({
  id: ObjectIdSchema,
  sku: productFields.sku,
  categoryId: productFields.categoryId,
  categoryName: z.string().nullable(),
  name: z.string(),
  brand: z.string().nullable(),
  generic: z.string().nullable(),
  strength: z.string().nullable(),
  form: PharmacyProductFormSchema,
  packSize: z.string().nullable(),
  /** Public URLs, up to `PHARMACY_PRODUCT_IMAGES_MAX`. The first is the main picture. */
  images: z.array(z.string()).max(PHARMACY_PRODUCT_IMAGES_MAX),
  description: z.string().nullable(),
  mrpPaise: PaiseSchema,
  pricePaise: PaiseSchema,
  gstPercent: PharmacyGstPercentSchema,
  hsn: z.string().nullable(),
  prescriptionRequired: z.boolean(),
  stock: z.number().int().nonnegative(),
  lowStockAt: z.number().int().nonnegative(),
  /** `stock` is 0. The server hides such a product from patients on its own. */
  outOfStock: z.boolean(),
  /** `stock` is above 0 and at or below `lowStockAt`. */
  lowStock: z.boolean(),
  batches: z.array(PharmacyBatchSchema),
  active: z.boolean(),
  /**
   * Set when the Doqto team hid the product (it is then `active: false` and the shop cannot turn
   * it back on). The reason is for the shop. Absent or `null` otherwise.
   */
  adminHidden: z.object({ reason: z.string(), at: IsoDateTimeSchema }).nullable().optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PharmacyProduct = z.infer<typeof PharmacyProductSchema>;

/**
 * `POST /console/workspaces/:id/pharmacy/products`. `stock` is the opening count (it is
 * recorded as a `received` movement). Images are uploaded after, with `.../products/:id/images`.
 */
export const CreatePharmacyProductRequestSchema = z
  .object({
    name: productFields.name,
    form: productFields.form,
    mrpPaise: productFields.mrpPaise,
    pricePaise: productFields.pricePaise,
    sku: productFields.sku.optional(),
    categoryId: productFields.categoryId.optional(),
    brand: productFields.brand.optional(),
    generic: productFields.generic.optional(),
    strength: productFields.strength.optional(),
    packSize: productFields.packSize.optional(),
    description: productFields.description.optional(),
    gstPercent: productFields.gstPercent.default(12),
    hsn: productFields.hsn.optional(),
    prescriptionRequired: productFields.prescriptionRequired.default(false),
    stock: stockCount.default(0),
    lowStockAt: productFields.lowStockAt.default(5),
    batches: productFields.batches.default([]),
    active: productFields.active.default(true),
  })
  .strict()
  .refine((v) => v.pricePaise <= v.mrpPaise, priceNotAboveMrp);
export type CreatePharmacyProductRequest = z.infer<typeof CreatePharmacyProductRequestSchema>;

/**
 * `PATCH /console/workspaces/:id/pharmacy/products/:productId`: any of the fields except
 * `stock` (use the stock route). When only one of the two prices is sent, the server checks it
 * against the stored other one.
 */
export const UpdatePharmacyProductRequestSchema = z
  .object({
    name: productFields.name.optional(),
    form: productFields.form.optional(),
    mrpPaise: productFields.mrpPaise.optional(),
    pricePaise: productFields.pricePaise.optional(),
    sku: productFields.sku.optional(),
    categoryId: productFields.categoryId.optional(),
    brand: productFields.brand.optional(),
    generic: productFields.generic.optional(),
    strength: productFields.strength.optional(),
    packSize: productFields.packSize.optional(),
    description: productFields.description.optional(),
    gstPercent: productFields.gstPercent.optional(),
    hsn: productFields.hsn.optional(),
    prescriptionRequired: productFields.prescriptionRequired.optional(),
    lowStockAt: productFields.lowStockAt.optional(),
    batches: productFields.batches.optional(),
    active: productFields.active.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Send a field to change',
  })
  .refine(
    (v) => v.pricePaise === undefined || v.mrpPaise === undefined || v.pricePaise <= v.mrpPaise,
    priceNotAboveMrp,
  );
export type UpdatePharmacyProductRequest = z.infer<typeof UpdatePharmacyProductRequestSchema>;

export const PHARMACY_PRODUCT_STATUS_FILTERS = ['all', 'active', 'hidden'] as const;
export const PHARMACY_PRODUCT_STOCK_FILTERS = ['all', 'low', 'out'] as const;

/** `GET /console/workspaces/:id/pharmacy/products` */
export const PharmacyProductListQuerySchema = CursorQuerySchema.extend({
  q: z.string().trim().min(1).max(80).optional(),
  categoryId: ObjectIdSchema.optional(),
  status: z.enum(PHARMACY_PRODUCT_STATUS_FILTERS).default('all'),
  stock: z.enum(PHARMACY_PRODUCT_STOCK_FILTERS).default('all'),
}).strict();
export type PharmacyProductListQuery = z.infer<typeof PharmacyProductListQuerySchema>;

export const PharmacyProductPageSchema = pageSchema(PharmacyProductSchema).extend({
  total: z.number().int().nonnegative(),
});
export type PharmacyProductPage = z.infer<typeof PharmacyProductPageSchema>;

// ---- Stock ---------------------------------------------------------------------------------

/** Reasons a shop gives when it adjusts stock by hand. */
export const PHARMACY_STOCK_REASONS = ['received', 'damaged', 'expired', 'correction'] as const;
export const PharmacyStockReasonSchema = z.enum(PHARMACY_STOCK_REASONS);
export type PharmacyStockReason = z.infer<typeof PharmacyStockReasonSchema>;

/** What a movement in the history can be: the manual reasons, plus what the server writes. */
export const PHARMACY_MOVEMENT_REASONS = [
  ...PHARMACY_STOCK_REASONS,
  'order_placed',
  'order_cancelled',
  'import',
] as const;
export const PharmacyMovementReasonSchema = z.enum(PHARMACY_MOVEMENT_REASONS);
export type PharmacyMovementReason = z.infer<typeof PharmacyMovementReasonSchema>;

/**
 * `POST /console/workspaces/:id/pharmacy/products/:productId/stock`. `delta` is the change
 * (not the new count). `received` adds, `damaged` and `expired` remove, `correction` may do
 * either. The result can never be below 0 (`CONFLICT` otherwise).
 */
export const AdjustPharmacyStockRequestSchema = z
  .object({
    delta: z
      .number()
      .int()
      .min(-PHARMACY_STOCK_DELTA_MAX)
      .max(PHARMACY_STOCK_DELTA_MAX)
      .refine((d) => d !== 0, { message: 'The change cannot be 0' }),
    reason: PharmacyStockReasonSchema,
    note: z.string().trim().max(200).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.reason === 'received' && v.delta < 0) {
      ctx.addIssue({ code: 'custom', path: ['delta'], message: 'Received stock must be added' });
    }
    if ((v.reason === 'damaged' || v.reason === 'expired') && v.delta > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['delta'],
        message: 'Damaged or expired stock must be removed',
      });
    }
  });
export type AdjustPharmacyStockRequest = z.infer<typeof AdjustPharmacyStockRequestSchema>;

export const PharmacyStockMovementSchema = z.object({
  id: ObjectIdSchema,
  productId: ObjectIdSchema,
  delta: z.number().int(),
  /** The count right after this movement. */
  stockAfter: z.number().int().nonnegative(),
  reason: PharmacyMovementReasonSchema,
  note: z.string().nullable(),
  /** Set when the movement came from an order. */
  orderId: ObjectIdSchema.nullable(),
  /** Who did it (`null` for the system). */
  actorName: z.string().nullable(),
  at: IsoDateTimeSchema,
});
export type PharmacyStockMovement = z.infer<typeof PharmacyStockMovementSchema>;

/** `POST .../products/:productId/stock` returns the product and the movement it wrote. */
export const PharmacyStockAdjustmentResultSchema = z.object({
  product: PharmacyProductSchema,
  movement: PharmacyStockMovementSchema,
});
export type PharmacyStockAdjustmentResult = z.infer<typeof PharmacyStockAdjustmentResultSchema>;

/** `GET .../products/:productId/stock-movements`, newest first. */
export const PharmacyStockMovementPageSchema = pageSchema(PharmacyStockMovementSchema);
export type PharmacyStockMovementPage = z.infer<typeof PharmacyStockMovementPageSchema>;
export const PharmacyStockMovementQuerySchema = CursorQuerySchema;
export type PharmacyStockMovementQuery = z.infer<typeof PharmacyStockMovementQuerySchema>;

/** The next stock count, or `null` when the change would take it below 0. */
export function applyPharmacyStockDelta(stock: number, delta: number): number | null {
  const next = stock + delta;
  return next < 0 ? null : next;
}

/** Derived flags the server sets on every product it returns. */
export function pharmacyStockFlags(
  stock: number,
  lowStockAt: number,
): { outOfStock: boolean; lowStock: boolean } {
  return { outOfStock: stock === 0, lowStock: stock > 0 && stock <= lowStockAt };
}

// ---- Product images and CSV import ---------------------------------------------------------

/** Accepted product picture types (`POST .../products/:productId/images`, multipart `file`). */
export const PHARMACY_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PHARMACY_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** Columns of the CSV template, in order. `mrp` and `price` are in rupees in the file. */
export const PHARMACY_IMPORT_COLUMNS = [
  'sku',
  'name',
  'brand',
  'generic',
  'strength',
  'form',
  'packSize',
  'category',
  'mrp',
  'price',
  'gstPercent',
  'hsn',
  'prescriptionRequired',
  'stock',
  'lowStockAt',
] as const;

export const PharmacyImportRowErrorSchema = z.object({
  /** The line in the file; the header is line 1. */
  row: z.number().int().min(2),
  field: z.string().nullable(),
  message: z.string(),
});
export type PharmacyImportRowError = z.infer<typeof PharmacyImportRowErrorSchema>;

/** `POST .../products/import` (multipart `file`). Valid rows are saved, invalid rows skipped. */
export const PharmacyImportResultSchema = z.object({
  total: z.number().int().nonnegative(),
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  errors: z.array(PharmacyImportRowErrorSchema),
});
export type PharmacyImportResult = z.infer<typeof PharmacyImportResultSchema>;
