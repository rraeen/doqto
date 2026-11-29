import { PHARMACY_SETTLEMENT_STATUSES, type PharmacySettlementStatus } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * A settlement statement of one shop (PH-62): the ledger entries that became payable and were not
 * settled yet, up to the end of `periodTo`. The entries it took are listed in `entryIds` and carry
 * this statement's id in `settlementId`, so an entry is on one statement only. The amounts are the
 * sums of those entries, in integer paise, and never change after the statement is sealed. It holds
 * no patient, address or medicine data: the lines are read from the ledger, which has none either.
 */
@Schema({ collection: 'pharmacySettlements', timestamps: false, strict: true })
export class PharmacySettlementRecord {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** `ST/<shop code>/<period end>`; unique, like the period itself. */
  @Prop({ required: true }) number: string;
  /** IST days, `YYYY-MM-DD`. */
  @Prop({ required: true }) periodFrom: string;
  @Prop({ required: true }) periodTo: string;
  @Prop({ type: String, enum: PHARMACY_SETTLEMENT_STATUSES, default: 'pending' })
  status: PharmacySettlementStatus;
  @Prop({ default: 0 }) grossPaise: number;
  @Prop({ default: 0 }) commissionPaise: number;
  @Prop({ default: 0 }) refundsPaise: number;
  /** Delivery fees less any refunded. Information; in the net only if the owner decides so. */
  @Prop({ default: 0 }) deliveryFeesPaise: number;
  @Prop({ default: 0 }) netPaise: number;
  @Prop({ default: 0 }) orderCount: number;
  /** The ledger entries on this statement (an immutable snapshot of what was claimed). */
  @Prop({ type: [Types.ObjectId], default: [] }) entryIds: Types.ObjectId[];
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true }) generatedBy: Types.ObjectId;
  @Prop({ required: true }) generatedAt: Date;
  /** Set once the totals are written. A statement without it is still being made. */
  @Prop({ type: Date, default: null }) sealedAt: Date | null;
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  @Prop({ type: String, default: null }) reference: string | null;
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null }) paidBy: Types.ObjectId | null;
}
export type PharmacySettlementDocument = HydratedDocument<PharmacySettlementRecord>;
export const PharmacySettlementSchema = SchemaFactory.createForClass(PharmacySettlementRecord);
// A shop has one statement per period end: two runs for the same period cannot both make one.
PharmacySettlementSchema.index({ unitId: 1, periodTo: 1 }, { unique: true });
PharmacySettlementSchema.index({ number: 1 }, { unique: true });
// A payout reference belongs to one statement.
PharmacySettlementSchema.index(
  { reference: 1 },
  { unique: true, partialFilterExpression: { reference: { $type: 'string' } } },
);
PharmacySettlementSchema.index({ status: 1, periodTo: -1 });
PharmacySettlementSchema.index({ unitId: 1, generatedAt: -1 });
