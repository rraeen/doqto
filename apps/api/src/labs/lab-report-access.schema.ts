import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * One time a report link was issued. The row names the person, their role, the booking and the
 * time. It never stores the file, the file name or the link.
 */
@Schema({ collection: 'labReportAccess', timestamps: false, strict: true })
export class LabReportAccess {
  @Prop({ required: true }) bookingId: string;
  @Prop({ required: true }) actorId: string;
  @Prop({ required: true, maxlength: 120 }) actorName: string;
  @Prop({ type: String, enum: ['patient', 'lab'], required: true }) role: 'patient' | 'lab';
  @Prop({ type: String, enum: ['open', 'download'], required: true }) action: 'open' | 'download';
  @Prop({ required: true }) at: Date;
}

export type LabReportAccessDocument = HydratedDocument<LabReportAccess>;
export const LabReportAccessSchema = SchemaFactory.createForClass(LabReportAccess);
LabReportAccessSchema.index({ bookingId: 1, at: -1 });
LabReportAccessSchema.index({ at: -1 });
