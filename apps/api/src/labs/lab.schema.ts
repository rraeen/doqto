import {
  LAB_BOOKING_STATUSES,
  LAB_COLLECTION_MODES,
  LAB_ONLINE_PAYMENT_STATUSES,
  LAB_PAYMENT_METHODS,
  LAB_PAYMENT_MODES,
  LAB_REFUND_REASONS,
  LAB_WINDOWS,
  type LabBookingStatus,
  type LabCollectionMode,
  type LabOnlinePaymentStatus,
  type LabPaymentMethod,
  type LabPaymentMode,
  type LabRefundReason,
  type LabWindow,
} from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * The patient-facing listing of an approved lab. It is written from the lab's application when
 * Doqto approves it (`UnitPublishingService`) and taken off the site when the approval is
 * withdrawn. The lab's tests are in `LabTest`.
 */
@Schema({ collection: 'labs', timestamps: true, strict: true })
export class Lab {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  /** Unique, from the name and city; never changes once listed. */
  @Prop({ required: true }) slug: string;
  /** Lower-cased, like `Doctor.city`, so a city search matches whatever case the lab typed. */
  @Prop({ required: true }) city: string;
  @Prop({ required: true }) cityLabel: string;
  @Prop({ required: true }) address: string;
  @Prop({ default: false }) nablAccredited: boolean;
  @Prop({ default: false }) homeCollection: boolean;
  @Prop() turnaroundHours?: number;
  /** Shown at once. Not part of the Doqto review. */
  @Prop() phone?: string;
  @Prop() about?: string;
  @Prop() photoKey?: string;
  @Prop() photoUrl?: string;
  /** Weekly sessions. Empty means the lab has not set hours yet, so every window stays open. */
  @Prop({ type: [{ day: Number, start: String, end: String }], default: [] })
  hours: { day: number; start: string; end: string }[];
  /** IST dates (`YYYY-MM-DD`) the lab is closed. */
  @Prop({ type: [String], default: [] }) closedDates: string[];
  /** PIN codes where home collection is offered. */
  @Prop({ type: [String], default: [] }) homePins: string[];
  /** Bookings accepted per window. Missing means no limit. */
  @Prop({ type: Object })
  capacity?: { morning?: number | null; afternoon?: number | null; evening?: number | null };
  /** Hours of notice before the window starts. */
  @Prop({ default: 2 }) noticeHours: number;
  /** New requests are refused while this is set, until `resumeOn` (that day is open again). */
  @Prop({ default: false }) paused: boolean;
  @Prop() resumeOn?: string;
  /** When false, only the owner is emailed. The owner is always emailed. */
  @Prop({ default: true }) notifyStaff: boolean;
  @Prop({ default: false }) isListed: boolean;
  /** Doqto's take-down (LB-23). Apart from `isListed`, so nothing the lab saves can undo it. */
  @Prop({ type: Date }) adminHiddenAt?: Date;
  @Prop({ type: String }) adminHiddenReason?: string;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) adminHiddenBy?: Types.ObjectId;
  @Prop({ default: false }) isDemo: boolean;
}
export type LabDocument = HydratedDocument<Lab>;
export const LabSchema = SchemaFactory.createForClass(Lab);
LabSchema.index({ unitId: 1 }, { unique: true });
LabSchema.index({ slug: 1 }, { unique: true });
LabSchema.index({ isListed: 1, city: 1 });

/** A group of tests ("Blood", "Thyroid"), made by the lab. */
@Schema({ collection: 'labCategories', timestamps: true, strict: true })
export class LabCategory {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) name: string;
}
export type LabCategoryDocument = HydratedDocument<LabCategory>;
export const LabCategorySchema = SchemaFactory.createForClass(LabCategory);
LabCategorySchema.index({ unitId: 1, name: 1 }, { unique: true });

/** One test the lab offers, with its price (in paise). */
@Schema({ collection: 'labTests', timestamps: true, strict: true })
export class LabTest {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ type: Types.ObjectId, ref: 'LabCategory' }) categoryId?: Types.ObjectId;
  @Prop({ required: true }) pricePaise: number;
  @Prop() sampleType?: string;
  @Prop() preparation?: string;
  @Prop() turnaroundHours?: number;
  @Prop({ default: false }) homeCollection: boolean;
  /** Switched off: hidden from patients, kept for old bookings. */
  @Prop({ default: true }) active: boolean;
  /** Doqto's take-down (LB-23). Apart from `active`, so nothing the lab saves can undo it. */
  @Prop({ type: Date }) adminHiddenAt?: Date;
  @Prop({ type: String }) adminHiddenReason?: string;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) adminHiddenBy?: Types.ObjectId;
}
export type LabTestDocument = HydratedDocument<LabTest>;
export const LabTestSchema = SchemaFactory.createForClass(LabTest);
LabTestSchema.index({ unitId: 1, active: 1 });

class BookingItem {
  @Prop({ type: Types.ObjectId, required: true }) testId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) pricePaise: number;
}

class LabStatusEntry {
  @Prop({ type: String, enum: LAB_BOOKING_STATUSES, required: true }) status: LabBookingStatus;
  @Prop({ required: true }) at: Date;
  /** The day and window this step replaced. */
  @Prop() date?: string;
  @Prop({ type: String, enum: LAB_WINDOWS }) window?: LabWindow;
  /** Why a report was replaced. Never a result. */
  @Prop() note?: string;
}

class BookingPayment {
  @Prop({ required: true }) amountPaise: number;
  @Prop({ type: String, enum: LAB_PAYMENT_MODES, required: true }) mode: LabPaymentMode;
  @Prop() reason?: string;
  @Prop({ required: true }) paidAt: Date;
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true }) recordedBy: Types.ObjectId;
}

/** One refund of an online payment (LB-36). `requested` until the gateway takes it. */
class OnlineRefund {
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) amountPaise: number;
  @Prop({ type: String, enum: LAB_REFUND_REASONS, required: true }) reason: LabRefundReason;
  @Prop({ type: String, enum: ['requested', 'pending', 'processed'], required: true })
  status: 'requested' | 'pending' | 'processed';
  @Prop({ type: String, default: null }) refundId: string | null;
  @Prop({ required: true }) at: Date;
  @Prop({ type: Date, default: null }) processedAt: Date | null;
  /** Set while one caller is asking the gateway, so two never ask at once. */
  @Prop({ type: Date, default: null }) callingUntil: Date | null;
}

/**
 * The online payment of a booking (LB-35), kept for refunds, the ledger and invoices (LB-36 to
 * LB-38). Card data and gateway payloads are never stored.
 */
class OnlinePayment {
  @Prop({ type: String, enum: LAB_ONLINE_PAYMENT_STATUSES, required: true })
  status: LabOnlinePaymentStatus;
  @Prop({ type: String, required: true }) gateway: 'demo' | 'razorpay';
  @Prop({ required: true }) gatewayOrderId: string;
  /** Earlier gateway orders of this booking (a retry after a failed payment). */
  @Prop({ type: [String], default: [] }) previousGatewayOrderIds: string[];
  /** Worked out by the server from the booking total. */
  @Prop({ required: true }) amountPaise: number;
  @Prop({ type: String, default: null }) paymentId: string | null;
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  /** The payment window saved by the team when the booking was made (AD-06); absent: built-in. */
  @Prop({ type: Number }) windowMinutes?: number;
  /** Reserved for refunds before the gateway is called (LB-36); never above `amountPaise`. */
  @Prop({ default: 0 }) refundRequestedPaise: number;
  /** Confirmed back to the patient. */
  @Prop({ default: 0 }) refundedPaise: number;
  /** At most one: a lab booking is only refunded in full (`LabRefundService`). */
  @Prop({ type: [OnlineRefund], default: [] }) refunds: OnlineRefund[];
}

class RetiredReport {
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) deleteAfter: Date;
}

/**
 * A patient's request for tests. The lab accepts or rejects; the patient pays at the lab, or online
 * first (LB-35: `payment_pending` until paid, the lab does not see it before). Names and prices of the tests are copied here, so a later price change does not
 * alter an old booking.
 */
@Schema({ collection: 'labBookings', timestamps: true, strict: true })
export class LabBooking {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) patientUserId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Lab', required: true }) labId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** Six characters the patient can read out at the lab. */
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) patientName: string;
  @Prop({ required: true }) patientPhone: string;
  @Prop({ type: [BookingItem], default: [] }) items: BookingItem[];
  @Prop({ required: true }) totalPaise: number;
  @Prop({ type: String, enum: LAB_COLLECTION_MODES, required: true }) mode: LabCollectionMode;
  /** IST day, `YYYY-MM-DD`. */
  @Prop({ required: true }) date: string;
  @Prop({ type: String, enum: LAB_WINDOWS, required: true }) window: LabWindow;
  @Prop() address?: string;
  @Prop() note?: string;
  @Prop({ type: String, enum: LAB_BOOKING_STATUSES, required: true }) status: LabBookingStatus;
  @Prop({ type: [LabStatusEntry], default: [] }) statusHistory: LabStatusEntry[];
  /** Why the lab said no, or why the sample could not be collected. */
  @Prop() rejectReason?: string;
  /** Paid at the lab, as the lab recorded it (LB-31). Never set on a booking paid online. */
  @Prop({ type: BookingPayment }) payment?: BookingPayment;
  /** How the patient pays (LB-35). Missing on older bookings, which are `at_lab`. */
  @Prop({ type: String, enum: LAB_PAYMENT_METHODS, default: 'at_lab' })
  paymentMethod?: LabPaymentMethod;
  /** Set when the patient pays online (LB-35). */
  @Prop({ type: OnlinePayment }) onlinePayment?: OnlinePayment;
  /** The patient deleted their Records copy of the report: do not make another. */
  @Prop({ default: false }) recordOptOut?: boolean;
  /** When the patient accepted the Records notice, and which version they saw. */
  @Prop() recordsConsentAt?: Date;
  @Prop() recordsNoticeVersion?: string;
  /** When the patient withdrew that agreement for this booking. */
  @Prop() recordsWithdrawnAt?: Date;
  /** When the collector said they reached the patient. */
  @Prop() arrivedAt?: Date;
  /** The staff member (or owner) who will collect the sample. */
  @Prop({ type: Types.ObjectId, ref: 'Account' }) assignedToAccountId?: Types.ObjectId;
  @Prop() reportKey?: string;
  @Prop() reportUploadedAt?: Date;
  /** Replaced files, kept for 30 days and then removed (LB-12). */
  @Prop({ type: [RetiredReport], default: [] }) retiredReports: RetiredReport[];
  @Prop({ type: Types.ObjectId, ref: 'Account' }) reportUploadedBy?: Types.ObjectId;
  @Prop({ default: false }) isDemo: boolean;
  /** Set when the new-request email has been claimed, so a repeat cannot send it twice. */
  @Prop() requestNotifiedAt?: Date;
  /** Set when the cancellation email has been claimed. */
  @Prop() cancelNotifiedAt?: Date;
  /** Set when the 20-hour expiry reminder has been claimed. */
  @Prop() expiryWarnedAt?: Date;
}
export type LabBookingDocument = HydratedDocument<LabBooking>;
export const LabBookingSchema = SchemaFactory.createForClass(LabBooking);
LabBookingSchema.index({ patientUserId: 1, createdAt: -1 });
LabBookingSchema.index({ unitId: 1, status: 1, date: 1 });
LabBookingSchema.index({ 'onlinePayment.gatewayOrderId': 1 }, { sparse: true });
