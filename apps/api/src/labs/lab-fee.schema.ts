import { LAB_FEE_STATUSES, type LabFeeStatus } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** The monthly partner fee Doqto set for one lab (LB-33). */
@Schema({ collection: 'labFees', timestamps: true, strict: true })
export class LabFee {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) amountPaise: number;
  /** First IST month charged, `YYYY-MM`. */
  @Prop({ required: true }) startMonth: string;
}
export type LabFeeDocument = HydratedDocument<LabFee>;
export const LabFeeSchema = SchemaFactory.createForClass(LabFee);
LabFeeSchema.index({ unitId: 1 }, { unique: true });

/** One month of a lab's fee. The amount is the fee when the month was charged. */
@Schema({ collection: 'labFeeMonths', timestamps: true, strict: true })
export class LabFeeMonthRecord {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** IST month, `YYYY-MM`. */
  @Prop({ required: true }) month: string;
  @Prop({ required: true }) amountPaise: number;
  @Prop({ type: String, enum: LAB_FEE_STATUSES, default: 'due' }) status: LabFeeStatus;
  /** One transfer may cover several months, so a reference is not unique. */
  @Prop({ type: String, default: null }) reference: string | null;
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null }) paidBy: Types.ObjectId | null;
}
export type LabFeeMonthDocument = HydratedDocument<LabFeeMonthRecord>;
export const LabFeeMonthRecordSchema = SchemaFactory.createForClass(LabFeeMonthRecord);
LabFeeMonthRecordSchema.index({ unitId: 1, month: 1 }, { unique: true });
