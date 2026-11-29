/**
 * Pharmacy, phase 2 (contract v2, PH-30): what patients see of a shop and its products, and the
 * patient's cart. Money is an integer number of paise everywhere, and prices include GST.
 *
 * ADR 0008: money never changes ranking. Nothing here carries a commission, a payment or a
 * "boost" field, and the shop query has no sort at all: shops are ordered by distance (then by
 * whether they are open and can deliver) and nothing else. Do not add such a field.
 * Prescription-only products are shown but cannot be added to a cart (phase 6 changes that).
 */
import { z } from 'zod';
import {
  CursorQuerySchema,
  IsoDateTimeSchema,
  ObjectIdSchema,
  PaiseSchema,
  TimeOfDaySchema,
  pageSchema,
} from './common';
import { NEAR_MESSAGE, parseNear } from './doctors';
import { PharmacyCartDeliverySchema } from './pharmacy-delivery-fee';
import {
  PharmacyGstPercentSchema,
  PharmacyHoursSchema,
  PharmacyProductFormSchema,
  PharmacyPincodeSchema,
} from './pharmacy';

// ---- Limits --------------------------------------------------------------------------------

/** The most of one product a cart line can hold (the server also caps it at the stock). */
export const PHARMACY_CART_LINE_QTY_MAX = 20;
export const PHARMACY_CART_LINES_MAX = 50;
/** Search radius default and maximum for `near`, in km. */
export const PHARMACY_NEAR_RADIUS_KM_DEFAULT = 15;
export const PHARMACY_NEAR_RADIUS_KM_MAX = 50;

// ---- Shops ---------------------------------------------------------------------------------

/** One shop in a list. */
export const PharmacyShopCardSchema = z.object({
  id: ObjectIdSchema,
  slug: z.string(),
  name: z.string(),
  logoUrl: z.string().nullable(),
  area: z.string().nullable(),
  city: z.string(),
  /** Taking orders now: the shop's open toggle is on and it is inside its opening hours. */
  open: z.boolean(),
  /** IST time the shop closes today, when `open`. */
  closesAt: TimeOfDaySchema.nullable(),
  /** When it opens next, when not `open` (an instant). */
  opensAt: IsoDateTimeSchema.nullable(),
  /** Kilometres from `near` (one decimal), or `null` when the query had no `near`. */
  distanceKm: z.number().nonnegative().nullable(),
  deliveryEnabled: z.boolean(),
  pickupEnabled: z.boolean(),
  deliveryFeePaise: PaiseSchema,
  /** Delivery is free above this much; `null` = never free. */
  freeDeliveryAbovePaise: PaiseSchema.nullable(),
  minOrderPaise: PaiseSchema,
  /** The usual minutes from accepting an order to the door. */
  etaMinutes: z.number().int().positive(),
  /**
   * Whether the shop delivers to the searched place: `true` / `false` when the query had a
   * `pincode` or `near`, `null` when it had neither.
   */
  deliversToYou: z.boolean().nullable(),
});
export type PharmacyShopCard = z.infer<typeof PharmacyShopCardSchema>;

/** A category with the number of products patients can see in it. */
export const PharmacyPublicCategorySchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  slug: z.string(),
  productCount: z.number().int().nonnegative(),
});
export type PharmacyPublicCategory = z.infer<typeof PharmacyPublicCategorySchema>;

/** `GET /pharmacies/:slug` */
export const PharmacyShopPageSchema = PharmacyShopCardSchema.extend({
  about: z.string().nullable(),
  addressLine: z.string(),
  pincode: z.string(),
  phone: z.string().nullable(),
  /** The map pin as `[lng, lat]`, or `null`. */
  location: z.tuple([z.number(), z.number()]).nullable(),
  hours: PharmacyHoursSchema,
  codEnabled: z.boolean(),
  /** The licence number is public (patients may check it). */
  drugLicenceNumber: z.string(),
  /** Categories with at least one visible product, in the shop's order. */
  categories: z.array(PharmacyPublicCategorySchema),
});
export type PharmacyShopPage = z.infer<typeof PharmacyShopPageSchema>;

/**
 * `GET /pharmacies?city=&near=&pincode=&q=&openNow=&cursor=&limit=`. Published shops only,
 * nearest first (shops without a pin after the ones with a distance, then by name). There is no
 * `sort` and no way to pay for position; unknown keys are `VALIDATION_FAILED`.
 */
export const PharmacySearchQuerySchema = CursorQuerySchema.extend({
  city: z.string().trim().min(1).max(80).optional(),
  /** `lat,lng` inside India. */
  near: z
    .string()
    .refine((v) => parseNear(v) !== null, NEAR_MESSAGE)
    .optional(),
  radiusKm: z.coerce
    .number()
    .min(1)
    .max(PHARMACY_NEAR_RADIUS_KM_MAX)
    .default(PHARMACY_NEAR_RADIUS_KM_DEFAULT),
  /** The patient's PIN code: sets `deliversToYou` on each card. */
  pincode: PharmacyPincodeSchema.optional(),
  /** Shop name, or a product the shop sells (name, brand or generic). */
  q: z.string().trim().min(2).max(60).optional(),
  /** `true` or absent: only shops that are open now. */
  openNow: z
    .enum(['true'])
    .transform(() => true)
    .optional(),
}).strict();
export type PharmacySearchQuery = z.input<typeof PharmacySearchQuerySchema>;

export const PharmacyShopPageListSchema = pageSchema(PharmacyShopCardSchema);
export type PharmacyShopList = z.infer<typeof PharmacyShopPageListSchema>;

// ---- Products ------------------------------------------------------------------------------

export const PHARMACY_STOCK_STATUSES = ['in_stock', 'low', 'out'] as const;
export const PharmacyStockStatusSchema = z.enum(PHARMACY_STOCK_STATUSES);
export type PharmacyStockStatus = z.infer<typeof PharmacyStockStatusSchema>;

/** One product in a list. The exact stock count is never shown. */
export const PharmacyProductCardSchema = z.object({
  id: ObjectIdSchema,
  shopSlug: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  generic: z.string().nullable(),
  strength: z.string().nullable(),
  form: PharmacyProductFormSchema,
  packSize: z.string().nullable(),
  /** The main picture, or `null`. */
  imageUrl: z.string().nullable(),
  mrpPaise: PaiseSchema,
  /** The selling price, GST included. At most the MRP. */
  pricePaise: PaiseSchema,
  /** Whole percent off the MRP (0 when the price equals it). */
  discountPercent: z.number().int().min(0).max(100),
  stockStatus: PharmacyStockStatusSchema,
  /** The most the patient can add (stock capped at `PHARMACY_CART_LINE_QTY_MAX`). */
  maxQuantity: z.number().int().nonnegative(),
  /** Shown as "Prescription needed: not available online yet"; cannot be added to a cart. */
  prescriptionRequired: z.boolean(),
  /** `!prescriptionRequired` and in stock. The server still checks again on add. */
  canAddToCart: z.boolean(),
});
export type PharmacyProductCard = z.infer<typeof PharmacyProductCardSchema>;

/** `GET /pharmacy-products/:id` */
export const PharmacyProductDetailSchema = PharmacyProductCardSchema.extend({
  images: z.array(z.string()),
  description: z.string().nullable(),
  categoryName: z.string().nullable(),
  categorySlug: z.string().nullable(),
  gstPercent: PharmacyGstPercentSchema,
  shop: z.object({
    slug: z.string(),
    name: z.string(),
    open: z.boolean(),
    deliveryEnabled: z.boolean(),
    pickupEnabled: z.boolean(),
  }),
});
export type PharmacyProductDetail = z.infer<typeof PharmacyProductDetailSchema>;

/**
 * `GET /pharmacies/:slug/products?category=&q=&inStock=&cursor=&limit=`. Hidden and inactive
 * products are never returned. `category` is a category slug. Ordered by name.
 */
export const PharmacyProductsQuerySchema = CursorQuerySchema.extend({
  category: z.string().trim().min(1).max(80).optional(),
  /** Name, brand or generic name. */
  q: z.string().trim().min(2).max(60).optional(),
  /** `true` or absent: only products in stock. */
  inStock: z
    .enum(['true'])
    .transform(() => true)
    .optional(),
}).strict();
export type PharmacyProductsQuery = z.input<typeof PharmacyProductsQuerySchema>;

export const PharmacyProductCardPageSchema = pageSchema(PharmacyProductCardSchema).extend({
  total: z.number().int().nonnegative(),
});
export type PharmacyProductCardPage = z.infer<typeof PharmacyProductCardPageSchema>;

// ---- Cart ----------------------------------------------------------------------------------

/** Why a cart line cannot be bought as it stands. */
export const PHARMACY_CART_LINE_ISSUES = [
  /** Stock is 0. */
  'out_of_stock',
  /** Fewer in stock than asked: `availableQty` says how many. */
  'not_enough_stock',
  /** The shop hid or removed the product. */
  'unavailable',
  /** A prescription-only product (should not get in, but is checked on every read). */
  'prescription_required',
] as const;
export const PharmacyCartLineIssueSchema = z.enum(PHARMACY_CART_LINE_ISSUES);
export type PharmacyCartLineIssue = z.infer<typeof PharmacyCartLineIssueSchema>;

/** One line, priced at today's price (the cart stores only product and quantity). */
export const PharmacyCartLineSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  strength: z.string().nullable(),
  packSize: z.string().nullable(),
  imageUrl: z.string().nullable(),
  qty: z.number().int().min(1).max(PHARMACY_CART_LINE_QTY_MAX),
  mrpPaise: PaiseSchema,
  /** Unit price now, GST included. */
  pricePaise: PaiseSchema,
  gstPercent: PharmacyGstPercentSchema,
  /** `pricePaise * qty`. Not counted in the bill when the line has an `issue`. */
  linePaise: PaiseSchema,
  /** The GST inside `linePaise`. */
  gstIncludedPaise: PaiseSchema,
  /** How many can be bought now (0 when unavailable). */
  availableQty: z.number().int().nonnegative(),
  /** `null` when the line can be bought as it is. */
  issue: PharmacyCartLineIssueSchema.nullable(),
});
export type PharmacyCartLine = z.infer<typeof PharmacyCartLineSchema>;

/** All integer paise. `totalPaise = itemsPaise + deliveryFeePaise`. */
export const PharmacyBillSchema = z.object({
  /** Sum of the lines without an issue (GST included). */
  itemsPaise: PaiseSchema,
  /** `0` when free delivery applies. */
  deliveryFeePaise: PaiseSchema,
  /** The GST inside `itemsPaise` (shown as "GST included"; delivery carries none here). */
  gstIncludedPaise: PaiseSchema,
  totalPaise: PaiseSchema,
  /** Total MRP of the same lines, so the page can show what the patient saves. */
  mrpTotalPaise: PaiseSchema,
  freeDeliveryApplied: z.boolean(),
  /** More to add for free delivery; `null` when there is no free-delivery offer or it applies. */
  amountToFreeDeliveryPaise: PaiseSchema.nullable(),
  minOrderPaise: PaiseSchema,
  /** More to add to reach the shop's minimum; `0` when reached. */
  amountToMinimumPaise: PaiseSchema,
});
export type PharmacyBill = z.infer<typeof PharmacyBillSchema>;

/** What stops checkout right now (empty list = the client may enable the button). */
export const PHARMACY_CART_BLOCKERS = [
  'empty',
  'unavailable_items',
  'below_minimum',
  'shop_closed',
  'delivery_off',
  /** PH-100: the chosen address is beyond the maximum delivery distance. */
  'outside_radius',
] as const;
export const PharmacyCartBlockerSchema = z.enum(PHARMACY_CART_BLOCKERS);
export type PharmacyCartBlocker = z.infer<typeof PharmacyCartBlockerSchema>;

export const PharmacyCartShopSchema = z.object({
  slug: z.string(),
  name: z.string(),
  open: z.boolean(),
  deliveryEnabled: z.boolean(),
  pickupEnabled: z.boolean(),
  /** The shop takes cash on delivery (PH-101); absent counts as no. */
  codEnabled: z.boolean().optional(),
});
export type PharmacyCartShop = z.infer<typeof PharmacyCartShopSchema>;

/**
 * `GET /me/pharmacy-cart`, and the result of every cart change. Price and stock are checked
 * again on every read. An empty cart has `shop: null`. The bill is for delivery; pickup has no
 * fee (the client shows `bill.itemsPaise`). Totals are the server's: the client never sums.
 */
export const PharmacyCartSchema = z.object({
  shop: PharmacyCartShopSchema.nullable(),
  lines: z.array(PharmacyCartLineSchema).max(PHARMACY_CART_LINES_MAX),
  bill: PharmacyBillSchema,
  blockers: z.array(PharmacyCartBlockerSchema),
  /** `true` when `blockers` is empty. */
  canCheckout: z.boolean(),
  /** The sum of `qty` over all lines (for the badge). */
  itemCount: z.number().int().nonnegative(),
  updatedAt: IsoDateTimeSchema.nullable(),
  /** PH-100: the delivery distance, only when `?addressId=` was sent (absent or `null` otherwise). */
  delivery: PharmacyCartDeliverySchema.nullable().optional(),
});
export type PharmacyCart =z.infer<typeof PharmacyCartSchema>;

const qty = z.number().int().min(1).max(PHARMACY_CART_LINE_QTY_MAX);

/**
 * `POST /me/pharmacy-cart/items`: add a product (adds to the quantity if it is there). When the
 * cart holds another shop's products the answer is `CONFLICT` with
 * `PharmacyCartConflictDetails` (`reason: 'different_shop'`); send it again with
 * `replace: true` to empty the cart first.
 */
export const AddPharmacyCartItemRequestSchema = z
  .object({
    productId: ObjectIdSchema,
    qty: qty.default(1),
    replace: z.boolean().default(false),
  })
  .strict();
export type AddPharmacyCartItemRequest = z.input<typeof AddPharmacyCartItemRequestSchema>;

/** `PATCH /me/pharmacy-cart/items/:productId`: set the quantity. */
export const UpdatePharmacyCartItemRequestSchema = z.object({ qty }).strict();
export type UpdatePharmacyCartItemRequest = z.infer<typeof UpdatePharmacyCartItemRequestSchema>;

/**
 * `PUT /me/pharmacy-cart`: replace the whole cart (for "order again" and for a client that
 * keeps the cart offline). Products must all belong to `shopSlug`; the same `CONFLICT` applies
 * when the cart holds another shop and `replace` is not set.
 */
export const PutPharmacyCartRequestSchema = z
  .object({
    shopSlug: z.string().trim().min(1).max(120),
    items: z
      .array(z.object({ productId: ObjectIdSchema, qty }).strict())
      .max(PHARMACY_CART_LINES_MAX)
      .refine((i) => new Set(i.map((x) => x.productId)).size === i.length, {
        message: 'A product can be in the cart once',
      }),
    replace: z.boolean().default(false),
  })
  .strict();
export type PutPharmacyCartRequest = z.input<typeof PutPharmacyCartRequestSchema>;

/** `GET /me/pharmacy-cart?fulfilment=` : the bill for a delivery (default) or a pickup. */
export const PHARMACY_CART_FULFILMENTS = ['delivery', 'pickup'] as const;
export const PharmacyCartQuerySchema = z
  .object({
    fulfilment: z.enum(PHARMACY_CART_FULFILMENTS).default('delivery'),
    /** PH-100: a saved address; the server resolves the delivery fee by distance for it. */
    addressId: ObjectIdSchema.optional(),
  })
  .strict();
export type PharmacyCartQuery = z.input<typeof PharmacyCartQuerySchema>;

/** Reasons a cart change is a `CONFLICT` (409). The client branches on `details.reason`. */
export const PHARMACY_CART_CONFLICT_REASONS = [
  /** The cart holds another shop. Resolve with `replace: true`, or keep the old cart. */
  'different_shop',
  /** The product needs a prescription. Nothing the client can retry. */
  'prescription_required',
  /** Not enough stock; `availableQty` says how many can be added. */
  'not_enough_stock',
  /** The product is hidden, removed or out of stock. */
  'unavailable',
  /** The shop is not published. */
  'shop_unavailable',
] as const;
export const PharmacyCartConflictReasonSchema = z.enum(PHARMACY_CART_CONFLICT_REASONS);
export type PharmacyCartConflictReason = z.infer<typeof PharmacyCartConflictReasonSchema>;

/** `error.details` of a cart `CONFLICT`. */
export const PharmacyCartConflictDetailsSchema = z.object({
  reason: PharmacyCartConflictReasonSchema,
  /** The shop the cart holds now (`different_shop`). */
  currentShop: z.object({ slug: z.string(), name: z.string() }).nullable().optional(),
  /** The shop of the product being added (`different_shop`). */
  requestedShop: z.object({ slug: z.string(), name: z.string() }).nullable().optional(),
  /** How many lines the old cart has, so the prompt can say what is lost (`different_shop`). */
  currentItemCount: z.number().int().nonnegative().optional(),
  /** `not_enough_stock`. */
  availableQty: z.number().int().nonnegative().optional(),
  productId: ObjectIdSchema.optional(),
});
export type PharmacyCartConflictDetails = z.infer<typeof PharmacyCartConflictDetailsSchema>;

// ---- Money rules (shared by the server and the mocks, so both agree) ------------------------

/** The GST inside a GST-inclusive amount: `amount * rate / (100 + rate)`, rounded to the paisa. */
export function pharmacyGstIncludedPaise(amountPaise: number, gstPercent: number): number {
  return Math.round((amountPaise * gstPercent) / (100 + gstPercent));
}

/** Whole percent off the MRP. */
export function pharmacyDiscountPercent(mrpPaise: number, pricePaise: number): number {
  if (mrpPaise <= 0 || pricePaise >= mrpPaise) return 0;
  return Math.round(((mrpPaise - pricePaise) * 100) / mrpPaise);
}

export interface PharmacyBillLineInput {
  mrpPaise: number;
  pricePaise: number;
  gstPercent: number;
  qty: number;
  /** A line with an issue is left out of the bill. */
  issue: PharmacyCartLineIssue | null;
}

export interface PharmacyBillShopInput {
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number | null;
  minOrderPaise: number;
}

/**
 * The bill of a cart. `fulfilment: 'pickup'` has no delivery fee. Total = items + delivery;
 * GST is already inside the item prices, so it is shown but never added.
 */
export function computePharmacyBill(
  lines: readonly PharmacyBillLineInput[],
  shop: PharmacyBillShopInput,
  fulfilment: 'delivery' | 'pickup' = 'delivery',
  /** PH-100: the fee resolved by distance; replaces `shop.deliveryFeePaise` when given. */
  deliveryFeeOverridePaise?: number,
): PharmacyBill {
  const baseFeePaise = deliveryFeeOverridePaise ?? shop.deliveryFeePaise;
  const ok = lines.filter((l) => l.issue === null);
  const itemsPaise = ok.reduce((sum, l) => sum + l.pricePaise * l.qty, 0);
  const mrpTotalPaise = ok.reduce((sum, l) => sum + l.mrpPaise * l.qty, 0);
  const gstIncludedPaise = ok.reduce(
    (sum, l) => sum + pharmacyGstIncludedPaise(l.pricePaise * l.qty, l.gstPercent),
    0,
  );
  const offer = shop.freeDeliveryAbovePaise;
  const free = offer !== null && itemsPaise > 0 && itemsPaise >= offer;
  const delivers = fulfilment === 'delivery' && itemsPaise > 0;
  const deliveryFeePaise = delivers && !free ? baseFeePaise : 0;
  return {
    itemsPaise,
    deliveryFeePaise,
    gstIncludedPaise,
    totalPaise: itemsPaise + deliveryFeePaise,
    mrpTotalPaise,
    freeDeliveryApplied: delivers && free && baseFeePaise > 0,
    amountToFreeDeliveryPaise:
      delivers && offer !== null && !free ? Math.max(0, offer - itemsPaise) : null,
    minOrderPaise: shop.minOrderPaise,
    amountToMinimumPaise: Math.max(0, shop.minOrderPaise - itemsPaise),
  };
}
