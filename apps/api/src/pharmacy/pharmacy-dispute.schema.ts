import { PHARMACY_DISPUTE_STATUSES, PHARMACY_PROBLEM_KINDS } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * A problem a patient reported on a delivered order (PH-51). It holds ids and a fixed reason only:
 * never the patient's free text, a medicine name or an address (the order has those, under its
 * own rules). Keyed by `userId` so account deletion can find it.
 */
@Schema({ collection: 'pharmacyDisputes', timestamps: true, strict: true })
export class PharmacyDispute {
  @Prop({ type: Types.ObjectId, ref: 'PharmacyOrder', required: true }) orderId: Types.ObjectId;
  @Prop({ required: true }) orderNumber: string;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) shopName: string;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  @Prop({ type: String, enum: PHARMACY_PROBLEM_KINDS, required: true })
  kind: (typeof PHARMACY_PROBLEM_KINDS)[number];
  @Prop({ type: String, enum: PHARMACY_DISPUTE_STATUSES, default: 'open' })
  status: (typeof PHARMACY_DISPUTE_STATUSES)[number];
  /** What the admin wrote when closing it. */
  @Prop({ type: String, default: null }) resolutionNote: string | null;
  @Prop({ default: 0 }) refundedPaise: number;
  @Prop({ type: Date, default: null }) resolvedAt: Date | null;
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null }) resolvedBy: Types.ObjectId | null;
}
export type PharmacyDisputeDocument = HydratedDocument<PharmacyDispute>;
export const PharmacyDisputeSchema = SchemaFactory.createForClass(PharmacyDispute);
// One open dispute per order and reason.
PharmacyDisputeSchema.index(
  { orderId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { status: 'open' }, name: 'one_open_per_order_kind' },
);
PharmacyDisputeSchema.index({ status: 1, createdAt: 1 });
PharmacyDisputeSchema.index({ userId: 1 });
