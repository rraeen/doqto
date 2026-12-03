import {
  LAB_LEDGER_TYPES,
  LAB_SETTLEMENT_STATUSES,
  type LabLedgerType,
  type LabSettlementStatus,
} from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * One money movement of an online-paid lab booking (LB-37): its payment, or a processed refund.
 * Signed integer paise from Doqto's side: a payment is positive, a refund negative. The commission
 * travels on the entry (the lab's percent when the patient paid), so `labPaise = amountPaise -
 * commissionPaise`. Pay-at-lab bookings never have entries. No patient, test or payment id is kept.
 */
@Schema({ collection: 'labLedger', timestamps: false, strict: true })
export class LabLedgerEntry {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'LabBooking', required: true }) bookingId: Types.ObjectId;
  @Prop({ required: true }) bookingCode: string;
  @Prop({ type: String, enum: LAB_LEDGER_TYPES, required: true }) type: LabLedgerType;
  /** `payment`, or the refund's own key: a replay finds the entry and writes nothing. */
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) amountPaise: number;
  @Prop({ required: true }) commissionPaise: number;
  @Prop({ required: true }) labPaise: number;
  /** The percent the commission was worked out with. */
  @Prop({ required: true }) percent: number;
  /** When the money moved (paid, refunded). */
  @Prop({ required: true }) at: Date;
  /** Set once the booking's report is ready; never for a booking that never got that far. */
  @Prop({ type: Date, default: null }) eligibleAt: Date | null;
  @Prop({ type: Types.ObjectId, default: null }) settlementId: Types.ObjectId | null;
}
export type LabLedgerDocument = HydratedDocument<LabLedgerEntry>;
export const LabLedgerSchema = SchemaFactory.createForClass(LabLedgerEntry);
LabLedgerSchema.index({ bookingId: 1, type: 1, key: 1 }, { unique: true });
LabLedgerSchema.index({ unitId: 1, eligibleAt: 1, settlementId: 1 });
LabLedgerSchema.index({ settlementId: 1 });

/** A statement of one lab (LB-37), the pharmacy statement design (PH-62). */
@Schema({ collection: 'labSettlements', timestamps: false, strict: true })
export class LabSettlementRecord {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) number: string;
  @Prop({ required: true }) periodFrom: string;
  @Prop({ required: true }) periodTo: string;
  @Prop({ type: String, enum: LAB_SETTLEMENT_STATUSES, default: 'pending' })
  status: LabSettlementStatus;
  @Prop({ default: 0 }) grossPaise: number;
  @Prop({ default: 0 }) commissionPaise: number;
  @Prop({ default: 0 }) refundsPaise: number;
  @Prop({ default: 0 }) netPaise: number;
  @Prop({ default: 0 }) bookingCount: number;
  @Prop({ type: [Types.ObjectId], default: [] }) entryIds: Types.ObjectId[];
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true }) generatedBy: Types.ObjectId;
  @Prop({ required: true }) generatedAt: Date;
  /** Set once the totals are written. A statement without it is still being made. */
  @Prop({ type: Date, default: null }) sealedAt: Date | null;
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  @Prop({ type: String, default: null }) reference: string | null;
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null }) paidBy: Types.ObjectId | null;
}
export type LabSettlementDocument = HydratedDocument<LabSettlementRecord>;
export const LabSettlementSchema = SchemaFactory.createForClass(LabSettlementRecord);
LabSettlementSchema.index({ unitId: 1, periodTo: 1 }, { unique: true });
LabSettlementSchema.index({ number: 1 }, { unique: true });
LabSettlementSchema.index(
  { reference: 1 },
  { unique: true, partialFilterExpression: { reference: { $type: 'string' } } },
);
LabSettlementSchema.index({ status: 1, periodTo: -1 });

/** One change of a lab's commission percent (LB-37). The latest one is the percent in force. */
@Schema({ collection: 'labCommissionChanges', timestamps: false, strict: true })
export class LabCommissionChange {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) percent: number;
  @Prop({ required: true }) previousPercent: number;
  @Prop({ required: true }) at: Date;
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true }) changedBy: Types.ObjectId;
  @Prop({ required: true }) reason: string;
}
export type LabCommissionChangeDocument = HydratedDocument<LabCommissionChange>;
export const LabCommissionChangeSchema = SchemaFactory.createForClass(LabCommissionChange);
LabCommissionChangeSchema.index({ unitId: 1, at: -1 });
