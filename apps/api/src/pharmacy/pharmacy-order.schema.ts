import {
  PHARMACY_ORDER_ACTORS,
  PHARMACY_ORDER_STATUSES,
  PHARMACY_PAYMENT_METHODS,
  PHARMACY_PAYMENT_STATUSES,
  PHARMACY_FULFILMENTS,
  type PharmacyBill,
  type PharmacyOrderActor,
  type PharmacyOrderStatus,
  type PharmacyPaymentMethod,
  type PharmacyPaymentStatus,
} from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false })
export class OrderItem {
  @Prop({ type: Types.ObjectId, required: true }) productId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ type: String, default: null }) brand: string | null;
  @Prop({ type: String, default: null }) strength: string | null;
  @Prop({ type: String, default: null }) packSize: string | null;
  @Prop({ type: String, default: null }) image: string | null;
  @Prop({ required: true, min: 1 }) qty: number;
  @Prop({ required: true }) mrpPaise: number;
  @Prop({ required: true }) pricePaise: number;
  @Prop({ required: true }) gstPercent: number;
  @Prop({ required: true }) linePaise: number;
  @Prop({ required: true }) gstIncludedPaise: number;
  /** Taken off the order by an accepted partial fill (PH-51): not packed, not charged, stock given back. */
  @Prop({ default: false }) removed: boolean;
}
const OrderItemSchema = SchemaFactory.createForClass(OrderItem);

@Schema({ _id: false })
export class StatusEntry {
  @Prop({ type: String, enum: PHARMACY_ORDER_STATUSES, required: true })
  status: PharmacyOrderStatus;
  @Prop({ required: true }) at: Date;
  @Prop({ type: String, enum: PHARMACY_ORDER_ACTORS, required: true }) actor: PharmacyOrderActor;
  @Prop({ type: String, default: null }) note: string | null;
}
const StatusEntrySchema = SchemaFactory.createForClass(StatusEntry);

@Schema({ _id: false })
export class PartialFillLine {
  @Prop({ type: Types.ObjectId, required: true }) productId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) qty: number;
  @Prop({ required: true }) linePaise: number;
}
const PartialFillLineSchema = SchemaFactory.createForClass(PartialFillLine);

/** The latest "some items are unavailable" round (PH-51). */
@Schema({ _id: false })
export class PartialFill {
  /** Names this round: the refund key is `partial-<changeId>`. */
  @Prop({ required: true }) changeId: string;
  @Prop({
    type: String,
    enum: ['awaiting_patient', 'accepted', 'declined', 'expired'],
    required: true,
  })
  status: 'awaiting_patient' | 'accepted' | 'declined' | 'expired';
  @Prop({ type: String, default: null }) reason: string | null;
  @Prop({ type: [PartialFillLineSchema], default: [] }) lines: PartialFillLine[];
  @Prop({ required: true }) requestedAt: Date;
  @Prop({ type: Date, default: null }) decidedAt: Date | null;
  @Prop({ default: 0 }) refundPaise: number;
  @Prop({ type: Number, default: null }) newTotalPaise: number | null;
}
const PartialFillSchema = SchemaFactory.createForClass(PartialFill);

/** The latest problem report, copied here so the order can show it (the dispute itself is its own record). */
@Schema({ _id: false })
export class OrderDispute {
  @Prop({ type: Types.ObjectId, required: true }) id: Types.ObjectId;
  @Prop({ required: true }) kind: string;
  @Prop({ type: String, enum: ['open', 'resolved', 'refunded', 'rejected'], required: true })
  status: 'open' | 'resolved' | 'refunded' | 'rejected';
  @Prop({ required: true }) openedAt: Date;
}
const OrderDisputeSchema = SchemaFactory.createForClass(OrderDispute);

/** One refund asked of the gateway. `key` makes asking again for the same refund a no-op. */
@Schema({ _id: false })
export class OrderRefund {
  /** `full` for the refund of the whole payment, else the caller's own key (a partial refund). */
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) amountPaise: number;
  @Prop({ required: true }) reason: string;
  /** `requested` (reserved, gateway not answered yet), `pending`, `processed`. */
  @Prop({ type: String, enum: ['requested', 'pending', 'processed'], required: true })
  status: 'requested' | 'pending' | 'processed';
  @Prop({ type: String, default: null }) refundId: string | null;
  @Prop({ required: true }) at: Date;
}
const OrderRefundSchema = SchemaFactory.createForClass(OrderRefund);

@Schema({ _id: false })
export class OrderPayment {
  @Prop({ type: String, enum: PHARMACY_PAYMENT_METHODS, required: true })
  method: PharmacyPaymentMethod;
  @Prop({ type: String, enum: PHARMACY_PAYMENT_STATUSES, required: true })
  status: PharmacyPaymentStatus;
  @Prop({ type: String, enum: ['demo', 'razorpay'], required: true }) gateway: 'demo' | 'razorpay';
  /** The gateway's order id (PH-44 finds the order by it). */
  @Prop({ required: true }) gatewayOrderId: string;
  /** What was asked of the gateway, in paise. */
  @Prop({ required: true }) amountPaise: number;
  /** Set when the payment is captured (PH-44). */
  @Prop({ type: String, default: null }) paymentId: string | null;
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  /** The payment window saved by the team when the order was made (AD-06); absent: built-in. */
  @Prop({ type: Number }) windowMinutes?: number;
  /** Refunded so far (processed refunds only). */
  @Prop({ default: 0 }) refundedPaise: number;
  /** Asked of the gateway so far (never above `amountPaise`): the cap for the next refund. */
  @Prop({ default: 0 }) refundRequestedPaise: number;
  @Prop({ type: [OrderRefundSchema], default: [] }) refunds: OrderRefund[];
  /** Earlier gateway orders of this order (a retry makes a new one); a late capture finds the order by them. */
  @Prop({ type: [String], default: [] }) previousGatewayOrderIds: string[];
}
const OrderPaymentSchema = SchemaFactory.createForClass(OrderPayment);

/**
 * The cash side of a cash on delivery order (PH-101). `collectedBy` is the Doqto staff member who
 * took the cash (never shown to patients or shops); `depositId` is the deposit that confirmed it.
 */
@Schema({ _id: false })
export class OrderCod {
  @Prop({ required: true }) amountDuePaise: number;
  @Prop({ type: String, enum: ['pending', 'collected', 'deposited'], default: 'pending' })
  cashStatus: 'pending' | 'collected' | 'deposited';
  @Prop({ default: 0 }) cashCollectedPaise: number;
  @Prop({ type: Date, default: null }) collectedAt: Date | null;
  @Prop({ type: Types.ObjectId, default: null }) collectedBy: Types.ObjectId | null;
  /** The IST day (`YYYY-MM-DD`) of the collection: the day the cash is reconciled under. */
  @Prop({ type: String, default: null }) collectedDay: string | null;
  @Prop({ type: Date, default: null }) depositedAt: Date | null;
  @Prop({ type: Types.ObjectId, default: null }) depositId: Types.ObjectId | null;
}
const OrderCodSchema = SchemaFactory.createForClass(OrderCod);

/** The shop as it was when the order was placed. */
@Schema({ _id: false })
export class OrderShop {
  @Prop({ required: true }) slug: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: '' }) phone: string;
  @Prop({ default: '' }) addressLine: string;
  @Prop({ default: '' }) city: string;
}
const OrderShopSchema = SchemaFactory.createForClass(OrderShop);

/**
 * A patient's pharmacy order (PH-43). Everything the order needs later is copied in: prices,
 * product names, the delivery address and the shop, so editing or removing the originals never
 * changes it. Money is integer paise. Personal data (address, phone, note) lives here and is
 * keyed by `userId`, so account deletion can find it; nothing in this module logs it.
 */
@Schema({ collection: 'pharmacyOrders', timestamps: true, strict: true })
export class PharmacyOrder {
  /** Human readable and unique: `PH-YYYYMMDD-NNNN` (IST day). */
  @Prop({ required: true }) number: string;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  /** The shop (its pharmacy unit). */
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: OrderShopSchema, required: true }) shop: OrderShop;
  @Prop({ type: String, enum: PHARMACY_FULFILMENTS, required: true })
  fulfilment: 'delivery' | 'pickup';
  @Prop({ type: [OrderItemSchema], required: true }) items: OrderItem[];
  /** The `PharmacyBill` at checkout. */
  @Prop({ type: Object, required: true }) bill: PharmacyBill;
  /** The delivery address copy; `null` for pickup. */
  @Prop({ type: Object, default: null }) address: Record<string, unknown> | null;
  @Prop({ required: true }) phone: string;
  @Prop({ type: String, default: null }) note: string | null;
  @Prop({ type: OrderPaymentSchema, required: true }) payment: OrderPayment;
  /** Cash on delivery only (PH-101); `null` for an online order. */
  @Prop({ type: OrderCodSchema, default: null }) cod: OrderCod | null;
  @Prop({ type: String, enum: PHARMACY_ORDER_STATUSES, required: true })
  status: PharmacyOrderStatus;
  @Prop({ type: [StatusEntrySchema], default: [] }) statusHistory: StatusEntry[];
  /** Why it was rejected or cancelled. */
  @Prop({ type: String, default: null }) reason: string | null;
  /** The delivery OTP: only its peppered hash and a sealed copy for the patient's own screen. */
  @Prop({ required: true }) deliveryOtpHash: string;
  @Prop({ required: true }) deliveryOtpSealed: string;
  /** Wrong OTP entries so far (PH-50). */
  @Prop({ default: 0 }) otpAttempts: number;
  /** Set when the OTP locked after too many wrong codes; only an admin unlock clears it (PH-50). */
  @Prop({ type: Date, default: null }) otpLockedAt: Date | null;
  /** The Doqto staff member who took it out for delivery, and when it was delivered (PH-50). */
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null })
  deliveryStaffId: Types.ObjectId | null;
  /** The delivery person who owns this order until it is delivered or released (DP-01). */
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null })
  assigneeAccountId: Types.ObjectId | null;
  @Prop({ type: String, default: null }) assigneeName: string | null;
  @Prop({ type: Date, default: null }) assignedAt: Date | null;
  @Prop({ type: [Object], default: [] })
  assignmentHistory: {
    action: 'assigned' | 'reassigned' | 'released' | 'claimed';
    accountId: string | null;
    name: string;
    at: Date;
    byAccountId: string;
    reason: string | null;
  }[];
  /** Set when a delivery could not be completed and the order returned to the queue (DL-07). */
  @Prop({ type: String, default: null }) deliveryFailReason: string | null;
  @Prop({ type: Date, default: null }) deliveredAt: Date | null;
  /** Who received the order, recorded at delivery (DL-01). */
  @Prop({ type: Object, default: null })
  deliveredTo: { receivedBy?: string; relation?: string; note?: string } | null;
  /** First name of the staff member who marked it delivered (DL-02). */
  @Prop({ type: String, default: null }) deliveredByName: string | null;
  @Prop({ type: PartialFillSchema, default: null }) partialFill: PartialFill | null;
  @Prop({ type: OrderDisputeSchema, default: null }) dispute: OrderDispute | null;
  /** Set once when the shop was told about this paid order (PH-54), so a replay never sends it twice. */
  @Prop({ type: Date, default: null }) shopNotifiedAt: Date | null;
  /** Set when the stock was given back (reject, cancel, expiry), so it happens once. */
  @Prop({ default: false }) stockReleased: boolean;
  /** `Idempotency-Key` of the checkout and a hash of its request. */
  @Prop({ required: true }) idempotencyKey: string;
  @Prop({ required: true }) requestHash: string;
  @Prop({ default: false }) isDemo: boolean;
}
export type PharmacyOrderDocument = HydratedDocument<PharmacyOrder>;
export const PharmacyOrderSchema = SchemaFactory.createForClass(PharmacyOrder);
PharmacyOrderSchema.index({ number: 1 }, { unique: true });
PharmacyOrderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
PharmacyOrderSchema.index({ userId: 1, createdAt: -1 });
PharmacyOrderSchema.index({ unitId: 1, status: 1, createdAt: -1 });
PharmacyOrderSchema.index({ 'payment.gatewayOrderId': 1 });
PharmacyOrderSchema.index({ 'payment.previousGatewayOrderIds': 1 });
PharmacyOrderSchema.index({ 'payment.paymentId': 1 }, { sparse: true });
// The expiry jobs (PH-45): unpaid orders by age, and paid orders waiting for the shop by payment time.
PharmacyOrderSchema.index({ status: 1, createdAt: 1 });
PharmacyOrderSchema.index({ status: 1, 'payment.paidAt': 1 });
