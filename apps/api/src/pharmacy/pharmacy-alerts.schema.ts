import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * One row per shop per IST day for which the daily stock-alert email was claimed (PH-65). The
 * unique index is the idempotency key: a second run, or a second instance, cannot send again.
 */
@Schema({ collection: 'pharmacyStockAlertRuns', timestamps: true, strict: true })
export class PharmacyStockAlertRun {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** IST day, `YYYY-MM-DD`. */
  @Prop({ required: true }) day: string;
  @Prop({ default: 0 }) lowStockCount: number;
  @Prop({ default: 0 }) expiringCount: number;
}
export type PharmacyStockAlertRunDocument = HydratedDocument<PharmacyStockAlertRun>;
export const PharmacyStockAlertRunSchema = SchemaFactory.createForClass(PharmacyStockAlertRun);
PharmacyStockAlertRunSchema.index({ unitId: 1, day: 1 }, { unique: true });
