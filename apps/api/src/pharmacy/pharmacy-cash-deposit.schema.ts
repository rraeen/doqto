import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** One deposit: a staff member handed in the cash of one day (PH-101). Amounts and ids only. */
@Schema({ collection: 'pharmacyCashDeposits', timestamps: true, strict: true })
export class PharmacyCashDeposit {
  @Prop({ type: Types.ObjectId, required: true }) staffId: Types.ObjectId;
  /** The IST day the cash was collected. */
  @Prop({ required: true }) date: string;
  @Prop({ required: true }) amountPaise: number;
  @Prop({ required: true }) reference: string;
  /** The admin who recorded it. */
  @Prop({ type: Types.ObjectId, required: true }) recordedBy: Types.ObjectId;
  @Prop({ required: true }) depositedAt: Date;
}
export type PharmacyCashDepositDocument = HydratedDocument<PharmacyCashDeposit>;
export const PharmacyCashDepositSchema = SchemaFactory.createForClass(PharmacyCashDeposit);
PharmacyCashDepositSchema.index({ date: 1, staffId: 1 });
