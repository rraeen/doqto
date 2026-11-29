/**
 * Pharmacy, phase 3 (contract v3, PH-40): addresses, checkout, orders and their statuses.
 *
 * Owner decisions (2026-11-26) that shape this file:
 * - D3 Doqto's own team delivers. The shop accepts, rejects, packs and marks an order
 *   `dispatched` (= ready for Doqto delivery). Doqto staff (actor `doqto_delivery`) take it,
 *   mark it `out_for_delivery` and `delivered` with the delivery OTP. The shop has no rider
 *   assignment and no delivery role.
 * - D4 Doqto collects all money: the payment method is `online`. `cod` is reserved in the type
 *   and checkout refuses it (`VALIDATION_FAILED`) until the owner decides.
 *
 * PENDING OWNER DECISION: shop pickup (`fulfilment: 'pickup'`, `ready_for_pickup`, `picked_up`).
 * Everything pickup-only is marked below and kept apart so it can be deleted in one go.
 *
 * Money is integer paise. Prices include GST (see `pharmacy-public.ts`).
 */
import { z } from 'zod';
import { PaymentOrderSchema } from './appointments';
import {
  CursorQuerySchema,
  GeoPointSchema,
  IsoDateTimeSchema,
  ObjectIdSchema,
  PaiseSchema,
  PhoneSchema,
  pageSchema,
} from './common';
import { PharmacyGstPercentSchema } from './pharmacy';
import { PharmacyBillSchema } from './pharmacy-public';

// ---- Limits and constants ------------------------------------------------------------------

/** Header that makes a checkout safe to send twice. 8 to 64 characters of `A-Z a-z 0-9 _ -`. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

export const MY_ADDRESSES_MAX = 10;
export const PHARMACY_ORDER_NOTE_MAX = 300;
export const PHARMACY_REASON_MIN = 3;
export const PHARMACY_REASON_MAX = 200;
/** The shop has this long to accept or reject a paid order before the system expires it. */
export const PHARMACY_SHOP_RESPONSE_MINUTES = 15;
/** An unpaid `payment_pending` order expires after this long. */
export const PHARMACY_PAYMENT_WINDOW_MINUTES = 15;
export const PHARMACY_DELIVERY_OTP_LENGTH = 6;
/** Wrong OTP entries allowed before the order is locked for Doqto support (`OTP_LOCKED`). */
export const PHARMACY_DELIVERY_OTP_ATTEMPTS = 5;

// ---- Addresses (`/me/addresses`) ------------------------------------------------------------

const pincode = z.string().regex(/^[1-9]\d{5}$/, 'Expected a 6-digit PIN code');

const addressFields = {
  /** "Home", "Mother's flat"... */
  label: z.string().trim().min(1).max(30),
  /** Who receives the order. */
  name: z.string().trim().min(2).max(80),
  phone: PhoneSchema,
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).nullable(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode,
  /** Optional map pin (`[lng, lat]`). */
  location: GeoPointSchema.nullable(),
};

/** One saved address. Only its owner can read it. */
export const PharmacyAddressSchema = z.object({
  id: ObjectIdSchema,
  ...addressFields,
  /** At most one address is the default. */
  isDefault: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PharmacyAddress = z.infer<typeof PharmacyAddressSchema>;

/** `GET /me/addresses` (default first, then newest first). */
export const PharmacyAddressListSchema = z.object({
  items: z.array(PharmacyAddressSchema).max(MY_ADDRESSES_MAX),
});
export type PharmacyAddressList = z.infer<typeof PharmacyAddressListSchema>;

/** `POST /me/addresses`. The first address is the default whatever `isDefault` says. */
export const CreatePharmacyAddressRequestSchema = z
  .object({
    ...addressFields,
    line2: addressFields.line2.optional(),
    location: addressFields.location.optional(),
    isDefault: z.boolean().default(false),
  })
  .strict();
export type CreatePharmacyAddressRequest = z.infer<typeof CreatePharmacyAddressRequestSchema>;

/** `PATCH /me/addresses/:id`: any field. `isDefault: true` makes it the only default. */
export const UpdatePharmacyAddressRequestSchema = z
  .object({
    label: addressFields.label.optional(),
    name: addressFields.name.optional(),
    phone: addressFields.phone.optional(),
    line1: addressFields.line1.optional(),
    line2: addressFields.line2.optional(),
    city: addressFields.city.optional(),
    state: addressFields.state.optional(),
    pincode: addressFields.pincode.optional(),
    location: addressFields.location.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Send a field to change',
  });
export type UpdatePharmacyAddressRequest = z.infer<typeof UpdatePharmacyAddressRequestSchema>;

/** The address as an order keeps it (a copy: editing or deleting the saved one changes nothing). */
export const PharmacyAddressSnapshotSchema = z.object({
  name: addressFields.name,
  phone: addressFields.phone,
  line1: addressFields.line1,
  line2: addressFields.line2,
  city: addressFields.city,
  state: addressFields.state,
  pincode,
  location: addressFields.location,
});
export type PharmacyAddressSnapshot = z.infer<typeof PharmacyAddressSnapshotSchema>;

// ---- Statuses and who may move an order -----------------------------------------------------

export const PHARMACY_ORDER_STATUSES = [
  /** Created, waiting for the online payment. Stock is already held. */
  'payment_pending',
  /** Paid; waiting for the shop to accept or reject. */
  'placed',
  'accepted',
  'rejected',
  'packed',
  /** The shop has packed it and handed it over: ready for Doqto delivery to collect. */
  'dispatched',
  /** Doqto delivery has picked it up and is on the way. */
  'out_for_delivery',
  'delivered',
  'cancelled',
  /** No payment, or no answer from the shop, in time. */
  'expired',
  // PENDING OWNER DECISION (pickup): drop these two and the pickup rows of the table if pickup goes.
  'ready_for_pickup',
  'picked_up',
] as const;
export const PharmacyOrderStatusSchema = z.enum(PHARMACY_ORDER_STATUSES);
export type PharmacyOrderStatus = z.infer<typeof PharmacyOrderStatusSchema>;

/** PENDING OWNER DECISION: the statuses that exist only for shop pickup. */
export const PHARMACY_PICKUP_STATUSES = ['ready_for_pickup', 'picked_up'] as const;

/**
 * Who moves an order. `doqto_delivery` is Doqto staff in the admin console (delivery and
 * support); `system` is the server itself (payment confirmation, expiry jobs).
 */
export const PHARMACY_ORDER_ACTORS = ['patient', 'shop', 'doqto_delivery', 'system'] as const;
export const PharmacyOrderActorSchema = z.enum(PHARMACY_ORDER_ACTORS);
export type PharmacyOrderActor = z.infer<typeof PharmacyOrderActorSchema>;

type Transitions = Partial<
  Record<PharmacyOrderStatus, Partial<Record<PharmacyOrderStatus, readonly PharmacyOrderActor[]>>>
>;

/**
 * Every allowed move: from, to, and the actors who may make it. Anything not here is refused by
 * the server. A cancel, reject or expiry of an order that was paid also starts a refund.
 */
export const PHARMACY_ORDER_TRANSITIONS: Transitions = {
  // The patient's payment arrives through the verify call or the gateway webhook (the server).
  payment_pending: {
    placed: ['patient', 'system'],
    cancelled: ['patient', 'system'],
    expired: ['system'],
  },
  placed: {
    accepted: ['shop'],
    rejected: ['shop'],
    cancelled: ['patient', 'doqto_delivery'],
    expired: ['system'],
  },
  accepted: {
    packed: ['shop'],
    cancelled: ['patient', 'shop', 'doqto_delivery'],
  },
  packed: {
    dispatched: ['shop'],
    // PENDING OWNER DECISION (pickup)
    ready_for_pickup: ['shop'],
    cancelled: ['doqto_delivery'],
  },
  dispatched: {
    out_for_delivery: ['doqto_delivery'],
    cancelled: ['doqto_delivery'],
  },
  out_for_delivery: {
    // The delivery OTP is checked by the server before this move.
    delivered: ['doqto_delivery'],
    cancelled: ['doqto_delivery'],
  },
  // PENDING OWNER DECISION (pickup)
  ready_for_pickup: {
    picked_up: ['shop'],
    cancelled: ['shop', 'doqto_delivery'],
  },
};

/** Whether `actor` may move an order from `from` to `to`. A move to the same status is refused. */
export function canTransition(
  from: PharmacyOrderStatus,
  to: PharmacyOrderStatus,
  actor: PharmacyOrderActor,
): boolean {
  return PHARMACY_ORDER_TRANSITIONS[from]?.[to]?.includes(actor) ?? false;
}

/** The statuses `actor` may move an order to from `from`. */
export function nextPharmacyStatuses(
  from: PharmacyOrderStatus,
  actor: PharmacyOrderActor,
): PharmacyOrderStatus[] {
  return PHARMACY_ORDER_STATUSES.filter((to) => canTransition(from, to, actor));
}

/** No move leaves these. */
export function isTerminalPharmacyStatus(status: PharmacyOrderStatus): boolean {
  return PHARMACY_ORDER_STATUSES.every((to) => !PHARMACY_ORDER_TRANSITIONS[status]?.[to]);
}

/** Moving to one of these gives the stock back; if the order was paid it also starts a refund. */
export const PHARMACY_REFUND_STATUSES = ['rejected', 'cancelled', 'expired'] as const;
export function pharmacyStatusReleasesOrder(status: PharmacyOrderStatus): boolean {
  return (PHARMACY_REFUND_STATUSES as readonly string[]).includes(status);
}

/**
 * Only a delivered order counts for the shop's settlement. (PENDING OWNER DECISION: if pickup
 * stays, `picked_up` would count too; today it does not.)
 */
export function isPharmacySettlementEligible(status: PharmacyOrderStatus): boolean {
  return status === 'delivered';
}

// ---- Payment ---------------------------------------------------------------------------------

/** `online` is the only method checkout accepts now (D4). `cod` is reserved, off until decided. */
export const PHARMACY_PAYMENT_METHODS = ['online', 'cod'] as const;
export const PharmacyPaymentMethodSchema = z.enum(PHARMACY_PAYMENT_METHODS);
export type PharmacyPaymentMethod = z.infer<typeof PharmacyPaymentMethodSchema>;
/** What checkout accepts today. */
export const PHARMACY_ENABLED_PAYMENT_METHODS: readonly PharmacyPaymentMethod[] = ['online'];

export const PHARMACY_PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refund_pending',
  'refunded',
  'refund_failed',
] as const;
export const PharmacyPaymentStatusSchema = z.enum(PHARMACY_PAYMENT_STATUSES);
export type PharmacyPaymentStatus = z.infer<typeof PharmacyPaymentStatusSchema>;

export const PharmacyOrderPaymentSchema = z.object({
  method: PharmacyPaymentMethodSchema,
  status: PharmacyPaymentStatusSchema,
  paidAt: IsoDateTimeSchema.nullable(),
  /** What has been refunded so far. */
  refundedPaise: PaiseSchema,
});
export type PharmacyOrderPayment = z.infer<typeof PharmacyOrderPaymentSchema>;

// ---- Order shapes -----------------------------------------------------------------------------

export const PHARMACY_FULFILMENTS = ['delivery', 'pickup'] as const;
/** PENDING OWNER DECISION: `pickup` goes if shop pickup is dropped. */
export const PharmacyFulfilmentSchema = z.enum(PHARMACY_FULFILMENTS);
export type PharmacyFulfilment = z.infer<typeof PharmacyFulfilmentSchema>;

/** One line as it was when the order was placed. Later price or name changes never touch it. */
export const PharmacyOrderItemSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  brand: z.string().nullable(),
  strength: z.string().nullable(),
  packSize: z.string().nullable(),
  image: z.string().nullable(),
  qty: z.number().int().min(1),
  mrpPaise: PaiseSchema,
  pricePaise: PaiseSchema,
  gstPercent: PharmacyGstPercentSchema,
  linePaise: PaiseSchema,
  gstIncludedPaise: PaiseSchema,
  /** The shop marked it unavailable (waiting for the patient, or already taken off the bill). */
  unavailable: z.boolean().optional(),
});
export type PharmacyOrderItem = z.infer<typeof PharmacyOrderItemSchema>;

// ---- Partial fill and problems (PH-51) -----------------------------------------------------

/** What a patient can report about a delivered order (a fixed list: no free text is stored). */
export const PHARMACY_PROBLEM_KINDS = [
  'wrong_item',
  'damaged_item',
  'missing_item',
  'not_delivered',
  'other',
] as const;
/** How long after delivery a problem can be reported. A placeholder until counsel confirms it. */
export const PHARMACY_PROBLEM_WINDOW_HOURS = 48;
/** How long the patient has to answer "some items are unavailable" before the order is cancelled. */
export const PHARMACY_PARTIAL_FILL_WINDOW_MINUTES = 15;

export const PHARMACY_PARTIAL_FILL_STATUSES = [
  'awaiting_patient',
  'accepted',
  'declined',
  'expired',
] as const;
export const PharmacyPartialFillStatusSchema = z.enum(PHARMACY_PARTIAL_FILL_STATUSES);
export type PharmacyPartialFillStatus = z.infer<typeof PharmacyPartialFillStatusSchema>;

/** One line the shop marked unavailable. */
export const PharmacyPartialFillLineSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  qty: z.number().int().min(1),
  linePaise: PaiseSchema,
});
export type PharmacyPartialFillLine = z.infer<typeof PharmacyPartialFillLineSchema>;

/**
 * The latest "some items are unavailable" round of an order. While `awaiting_patient` the shop
 * cannot pack; `respondBy` is when the order is cancelled if the patient does not answer.
 */
export const PharmacyPartialFillSchema = z.object({
  changeId: z.string(),
  status: PharmacyPartialFillStatusSchema,
  reason: z.string().nullable(),
  lines: z.array(PharmacyPartialFillLineSchema).min(1),
  requestedAt: IsoDateTimeSchema,
  respondBy: IsoDateTimeSchema.nullable(),
  decidedAt: IsoDateTimeSchema.nullable(),
  /** What the patient gets back for the removed lines (`accepted` only, else 0). */
  refundPaise: PaiseSchema,
  /** The new total once accepted, else `null`. */
  newTotalPaise: PaiseSchema.nullable(),
});
export type PharmacyPartialFill = z.infer<typeof PharmacyPartialFillSchema>;

export const PHARMACY_DISPUTE_STATUSES = ['open', 'resolved', 'refunded', 'rejected'] as const;
export const PharmacyDisputeStatusSchema = z.enum(PHARMACY_DISPUTE_STATUSES);
export type PharmacyDisputeStatus = z.infer<typeof PharmacyDisputeStatusSchema>;

/** The latest problem report on an order, as the patient, the shop and Doqto see it on the order. */
export const PharmacyDisputeSummarySchema = z.object({
  id: ObjectIdSchema,
  kind: z.enum(PHARMACY_PROBLEM_KINDS),
  status: PharmacyDisputeStatusSchema,
  openedAt: IsoDateTimeSchema,
});
export type PharmacyDisputeSummary = z.infer<typeof PharmacyDisputeSummarySchema>;

/** `POST /console/workspaces/:id/pharmacy/orders/:orderId/unavailable` (the order is `accepted`). */
export const MarkPharmacyItemUnavailableRequestSchema = z
  .object({
    productId: ObjectIdSchema,
    reason: z.string().trim().min(PHARMACY_REASON_MIN).max(PHARMACY_REASON_MAX).optional(),
  })
  .strict();
export type MarkPharmacyItemUnavailableRequest = z.infer<
  typeof MarkPharmacyItemUnavailableRequestSchema
>;

export const PharmacyStatusEntrySchema = z.object({
  status: PharmacyOrderStatusSchema,
  at: IsoDateTimeSchema,
  actor: PharmacyOrderActorSchema,
  /** A reason or note that went with the move (reject, cancel). */
  note: z.string().nullable(),
});
export type PharmacyStatusEntry = z.infer<typeof PharmacyStatusEntrySchema>;

/** The shop as the patient sees it on an order (a copy taken when the order was placed). */
export const PharmacyOrderShopSchema = z.object({
  slug: z.string(),
  name: z.string(),
  phone: z.string(),
  addressLine: z.string(),
  city: z.string(),
});
export type PharmacyOrderShop = z.infer<typeof PharmacyOrderShopSchema>;

const orderCore = {
  id: ObjectIdSchema,
  /** Human readable and unique, for example `PH-20261126-4821`. */
  number: z.string(),
  status: PharmacyOrderStatusSchema,
  fulfilment: PharmacyFulfilmentSchema,
  items: z.array(PharmacyOrderItemSchema).min(1),
  /** The server's bill at checkout; reused from the cart (`pharmacy-public.ts`). */
  bill: PharmacyBillSchema,
  payment: PharmacyOrderPaymentSchema,
  /** The patient's note to the shop. */
  note: z.string().nullable(),
  /** Why the shop rejected or someone cancelled. */
  reason: z.string().nullable(),
  statusHistory: z.array(PharmacyStatusEntrySchema),
  /** The latest unavailable-items round (PH-51); `null` or absent when there was none. */
  partialFill: PharmacyPartialFillSchema.nullable().optional(),
  /** The latest problem report (PH-51); `null` or absent when there is none. */
  dispute: PharmacyDisputeSummarySchema.nullable().optional(),
  placedAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
};

/**
 * `GET /me/pharmacy-orders/:id`: the patient's own order.
 * `deliveryOtp` is the code the patient reads out to Doqto delivery. It is set only while the
 * status is `out_for_delivery` and `null` in every other status and in every other shape.
 */
export const PharmacyOrderSchema = z.object({
  ...orderCore,
  shop: PharmacyOrderShopSchema,
  /** `null` for pickup. */
  address: PharmacyAddressSnapshotSchema.nullable(),
  phone: PhoneSchema,
  deliveryOtp: z.string().length(PHARMACY_DELIVERY_OTP_LENGTH).nullable(),
  /** PENDING OWNER DECISION (pickup): shown while `ready_for_pickup`. */
  pickupCode: z.string().nullable(),
  /** What the patient may do now (computed from the table): cancel is allowed before packing. */
  canCancel: z.boolean(),
});
export type PharmacyOrder = z.infer<typeof PharmacyOrderSchema>;

/** A row of `GET /me/pharmacy-orders`. */
export const PharmacyOrderSummarySchema = z.object({
  id: ObjectIdSchema,
  number: z.string(),
  status: PharmacyOrderStatusSchema,
  shopName: z.string(),
  itemCount: z.number().int().nonnegative(),
  totalPaise: PaiseSchema,
  placedAt: IsoDateTimeSchema,
});
export type PharmacyOrderSummary = z.infer<typeof PharmacyOrderSummarySchema>;

export const PHARMACY_ORDER_LIST_FILTERS = ['all', 'active', 'past'] as const;
/** `GET /me/pharmacy-orders?filter=&cursor=&limit=` (newest first). */
export const PharmacyOrderListQuerySchema = CursorQuerySchema.extend({
  filter: z.enum(PHARMACY_ORDER_LIST_FILTERS).default('all'),
}).strict();
export type PharmacyOrderListQuery = z.infer<typeof PharmacyOrderListQuerySchema>;

export const PharmacyOrderPageSchema = pageSchema(PharmacyOrderSummarySchema);
export type PharmacyOrderPage = z.infer<typeof PharmacyOrderPageSchema>;

/** Orders that are not finished (the "active" filter). */
export function isActivePharmacyStatus(status: PharmacyOrderStatus): boolean {
  return !isTerminalPharmacyStatus(status);
}

// ---- Checkout (`POST /me/pharmacy-orders`) ----------------------------------------------------

/**
 * Checkout from the signed-in patient's cart. Send the `Idempotency-Key` header
 * (`IDEMPOTENCY_KEY_HEADER`): the same key and body returns the same answer and never places a
 * second order; the same key with a different body is `CONFLICT`. The server ignores any total the
 * client computed except `expectedTotalPaise`, which is only compared: if the real total is
 * different the answer is `PRICE_CHANGED` and nothing is charged.
 */
export const CreatePharmacyOrderRequestSchema = z
  .object({
    fulfilment: PharmacyFulfilmentSchema,
    /** One of the patient's saved addresses. Required for `delivery`, not allowed for `pickup`. */
    addressId: ObjectIdSchema.optional(),
    /** Who to call about this order. */
    phone: PhoneSchema,
    note: z.string().trim().max(PHARMACY_ORDER_NOTE_MAX).optional(),
    /** `online` only for now; `cod` is reserved and answered with `VALIDATION_FAILED`. */
    paymentMethod: PharmacyPaymentMethodSchema.default('online'),
    /** The total the patient was shown, in paise. */
    expectedTotalPaise: PaiseSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.fulfilment === 'delivery' && !v.addressId) {
      ctx.addIssue({
        code: 'custom',
        path: ['addressId'],
        message: 'Choose a delivery address',
      });
    }
    if (v.fulfilment === 'pickup' && v.addressId) {
      ctx.addIssue({ code: 'custom', path: ['addressId'], message: 'Pickup has no address' });
    }
  });
export type CreatePharmacyOrderRequest = z.infer<typeof CreatePharmacyOrderRequestSchema>;

/** Whether checkout accepts the method today (the API answers `VALIDATION_FAILED` otherwise). */
export function isPharmacyPaymentMethodEnabled(method: PharmacyPaymentMethod): boolean {
  return PHARMACY_ENABLED_PAYMENT_METHODS.includes(method);
}

/** The order (`payment_pending`) and the gateway order to pay (Razorpay, or demo). */
export const CreatePharmacyOrderResponseSchema = z.object({
  order: PharmacyOrderSchema,
  payment: PaymentOrderSchema,
});
export type CreatePharmacyOrderResponse = z.infer<typeof CreatePharmacyOrderResponseSchema>;

/** `POST /me/pharmacy-orders/:id/pay/verify`: the Razorpay Checkout result. */
export const VerifyPharmacyPaymentRequestSchema = z
  .object({
    razorpayOrderId: z.string().min(1),
    razorpayPaymentId: z.string().min(1),
    razorpaySignature: z.string().min(1),
  })
  .strict();
export type VerifyPharmacyPaymentRequest = z.infer<typeof VerifyPharmacyPaymentRequestSchema>;

/** `POST /me/pharmacy-orders/:id/cancel` and the shop's cancel and reject. */
export const PharmacyReasonRequestSchema = z
  .object({ reason: z.string().trim().min(PHARMACY_REASON_MIN).max(PHARMACY_REASON_MAX) })
  .strict();
export type PharmacyReasonRequest = z.infer<typeof PharmacyReasonRequestSchema>;

/** `POST /me/pharmacy-orders/:id/cancel`: the reason is optional for the patient. */
export const CancelPharmacyOrderRequestSchema = z
  .object({
    reason: z.string().trim().min(PHARMACY_REASON_MIN).max(PHARMACY_REASON_MAX).optional(),
  })
  .strict();
export type CancelPharmacyOrderRequest = z.infer<typeof CancelPharmacyOrderRequestSchema>;

/** `POST /me/pharmacy-orders/:id/report-problem` (a delivered order; goes to Doqto support). */
export const ReportPharmacyProblemRequestSchema = z
  .object({
    kind: z.enum(PHARMACY_PROBLEM_KINDS),
    note: z.string().trim().min(PHARMACY_REASON_MIN).max(PHARMACY_ORDER_NOTE_MAX),
  })
  .strict();
export type ReportPharmacyProblemRequest = z.infer<typeof ReportPharmacyProblemRequestSchema>;

// ---- Checkout errors (`error.details`) ----------------------------------------------------------

/** `OUT_OF_STOCK`: nothing was reserved; each line says how many can be bought now. */
export const PharmacyOutOfStockDetailsSchema = z.object({
  items: z
    .array(
      z.object({ productId: ObjectIdSchema, name: z.string(), availableQty: z.number().int() }),
    )
    .min(1),
});
export type PharmacyOutOfStockDetails = z.infer<typeof PharmacyOutOfStockDetailsSchema>;

/** `PRICE_CHANGED`: prices or the delivery fee moved; nothing was charged. Show `bill` and ask again. */
export const PharmacyPriceChangedDetailsSchema = z.object({
  expectedTotalPaise: PaiseSchema,
  newTotalPaise: PaiseSchema,
  bill: PharmacyBillSchema,
});
export type PharmacyPriceChangedDetails = z.infer<typeof PharmacyPriceChangedDetailsSchema>;

/** `BELOW_MINIMUM`. */
export const PharmacyBelowMinimumDetailsSchema = z.object({
  minOrderPaise: PaiseSchema,
  amountToMinimumPaise: PaiseSchema,
});
export type PharmacyBelowMinimumDetails = z.infer<typeof PharmacyBelowMinimumDetailsSchema>;

/** `NOT_SERVICEABLE`: why the shop cannot deliver to this address. */
export const PHARMACY_NOT_SERVICEABLE_REASONS = [
  'pincode_not_served',
  'outside_radius',
  'delivery_off',
  'pickup_off',
] as const;
export const PharmacyNotServiceableDetailsSchema = z.object({
  reason: z.enum(PHARMACY_NOT_SERVICEABLE_REASONS),
});
export type PharmacyNotServiceableDetails = z.infer<typeof PharmacyNotServiceableDetailsSchema>;

// ---- Shop side (console, `ENDPOINTS.consolePharmacy.orders*`) --------------------------------

/**
 * The shop's view of an order: the patient's name and phone and where to send it, the lines and
 * the money. Never the delivery OTP and never payment gateway ids. The shop has no rider and
 * assigns nobody: after `dispatched` Doqto delivery takes over.
 */
export const PharmacyShopOrderSchema = z.object({
  ...orderCore,
  patientName: z.string(),
  patientPhone: PhoneSchema,
  address: PharmacyAddressSnapshotSchema.nullable(),
  /** When the shop must answer by (a `placed` order only), else `null`. */
  respondBy: IsoDateTimeSchema.nullable(),
  /** The next moves the shop may make (from the table). */
  actions: z.array(PharmacyOrderStatusSchema),
  /** Counts for the settlement ledger: `true` only once `delivered`. */
  settlementEligible: z.boolean(),
});
export type PharmacyShopOrder = z.infer<typeof PharmacyShopOrderSchema>;

export const PharmacyShopOrderRowSchema = z.object({
  id: ObjectIdSchema,
  number: z.string(),
  status: PharmacyOrderStatusSchema,
  patientName: z.string(),
  itemCount: z.number().int().nonnegative(),
  totalPaise: PaiseSchema,
  placedAt: IsoDateTimeSchema,
  respondBy: IsoDateTimeSchema.nullable(),
});
export type PharmacyShopOrderRow = z.infer<typeof PharmacyShopOrderRowSchema>;

/** `GET .../pharmacy/orders?status=&q=&cursor=&limit=` (`q`: order number or patient phone). */
export const PharmacyShopOrderListQuerySchema = CursorQuerySchema.extend({
  status: PharmacyOrderStatusSchema.optional(),
  q: z.string().trim().min(2).max(40).optional(),
}).strict();
export type PharmacyShopOrderListQuery = z.infer<typeof PharmacyShopOrderListQuerySchema>;

export const PharmacyShopOrderPageSchema = pageSchema(PharmacyShopOrderRowSchema).extend({
  total: z.number().int().nonnegative(),
});
export type PharmacyShopOrderPage = z.infer<typeof PharmacyShopOrderPageSchema>;

// ---- Doqto side (platform: delivery and support, `ENDPOINTS.platform.pharmacyOrder*`) --------

/**
 * The support picture of an order (PH-55): refunds asked of the gateway, how many payment attempts
 * there were, the money ledger entries by type and amount, and the invoice number. No gateway or
 * payment ids and no keys.
 */
export const PharmacyAdminSupportSchema = z.object({
  paymentAttempts: z.number().int().min(0),
  paidPaise: PaiseSchema,
  refunds: z.array(
    z.object({
      amountPaise: PaiseSchema,
      status: z.enum(['requested', 'pending', 'processed']),
      reason: z.string(),
      at: IsoDateTimeSchema,
    }),
  ),
  ledger: z.array(
    z.object({
      type: z.string(),
      /** Signed: deductions (commission, refund) are negative. */
      amountPaise: z.number().int(),
      at: IsoDateTimeSchema,
    }),
  ),
  invoiceNumber: z.string().nullable(),
});
export type PharmacyAdminSupport = z.infer<typeof PharmacyAdminSupportSchema>;

/** What Doqto delivery needs: where to collect, where to deliver, whom to call. */
export const PharmacyAdminOrderSchema = z.object({
  ...orderCore,
  shop: PharmacyOrderShopSchema,
  patientName: z.string(),
  patientPhone: PhoneSchema,
  address: PharmacyAddressSnapshotSchema.nullable(),
  /** Wrong OTP entries left before the order locks (`out_for_delivery` only), else `null`. */
  otpAttemptsLeft: z.number().int().min(0).nullable(),
  /** When the shop handed it over (`dispatched`) and when Doqto delivered it; `null` until then (PH-52). */
  dispatchedAt: IsoDateTimeSchema.nullable().optional(),
  deliveredAt: IsoDateTimeSchema.nullable().optional(),
  /** The delivery OTP is locked after too many wrong codes and needs an admin unlock. */
  otpLocked: z.boolean().optional(),
  /** Refunds, ledger and invoice for support (PH-55). */
  support: PharmacyAdminSupportSchema.optional(),
  actions: z.array(PharmacyOrderStatusSchema),
  settlementEligible: z.boolean(),
});
export type PharmacyAdminOrder = z.infer<typeof PharmacyAdminOrderSchema>;

export const PharmacyAdminOrderRowSchema = PharmacyShopOrderRowSchema.extend({
  shopName: z.string(),
  pincode: z.string().nullable(),
  /** For the call link: Doqto staff only (PH-52). */
  patientPhone: PhoneSchema.optional(),
  dispatchedAt: IsoDateTimeSchema.nullable().optional(),
  deliveredAt: IsoDateTimeSchema.nullable().optional(),
  otpLocked: z.boolean().optional(),
});
export type PharmacyAdminOrderRow = z.infer<typeof PharmacyAdminOrderRowSchema>;

/** `GET /platform/pharmacy-orders?status=&q=&cursor=&limit=` (`q`: order number or phone). */
export const PharmacyAdminOrderListQuerySchema = PharmacyShopOrderListQuerySchema;
export type PharmacyAdminOrderListQuery = PharmacyShopOrderListQuery;

export const PharmacyAdminOrderPageSchema = pageSchema(PharmacyAdminOrderRowSchema).extend({
  total: z.number().int().nonnegative(),
});
export type PharmacyAdminOrderPage = z.infer<typeof PharmacyAdminOrderPageSchema>;

/** `POST /platform/pharmacy-orders/:id/deliver`: the code the patient reads out. */
export const DeliverPharmacyOrderRequestSchema = z
  .object({ otp: z.string().regex(/^\d{6}$/, 'Expected the 6-digit delivery code') })
  .strict();
export type DeliverPharmacyOrderRequest = z.infer<typeof DeliverPharmacyOrderRequestSchema>;
