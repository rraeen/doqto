import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** One time a team member asked to see a hidden phone or address on an order. */
@Schema({ collection: 'adminViewLogs', timestamps: false, strict: true })
export class AdminViewLog {
  @Prop({ required: true }) accountId: string;
  @Prop({ required: true }) orderId: string;
  @Prop({ type: String, enum: ['phone', 'address'], required: true }) field: 'phone' | 'address';
  @Prop({ required: true }) at: Date;
}

export type AdminViewLogDocument = HydratedDocument<AdminViewLog>;
export const AdminViewLogSchema = SchemaFactory.createForClass(AdminViewLog);
AdminViewLogSchema.index({ accountId: 1, orderId: 1, at: -1 });
