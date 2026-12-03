import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** One time a team member asked to see a hidden patient field on an order or a lab booking. */
@Schema({ collection: 'adminViewLogs', timestamps: false, strict: true })
export class AdminViewLog {
  @Prop({ required: true }) accountId: string;
  @Prop({ required: true }) orderId: string;
  /** Set when `orderId` is a lab booking id (LB-21) or an appointment id (AD-03). */
  @Prop({ type: String, enum: ['labBooking', 'appointment'] })
  subject?: 'labBooking' | 'appointment';
  @Prop({ type: String, enum: ['phone', 'address', 'name'], required: true })
  field: 'phone' | 'address' | 'name';
  @Prop({ required: true }) at: Date;
}

export type AdminViewLogDocument = HydratedDocument<AdminViewLog>;
export const AdminViewLogSchema = SchemaFactory.createForClass(AdminViewLog);
AdminViewLogSchema.index({ accountId: 1, orderId: 1, at: -1 });
