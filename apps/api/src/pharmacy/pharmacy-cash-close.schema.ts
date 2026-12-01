import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** One closed cash day (FN-01). The note is required only when cash is still outstanding. */
@Schema({ collection: 'pharmacyCashCloses', timestamps: false, strict: true })
export class PharmacyCashClose {
  @Prop({ required: true, unique: true }) date: string;
  @Prop({ type: String, default: null }) note: string | null;
  @Prop({ type: Types.ObjectId, required: true }) closedBy: Types.ObjectId;
  @Prop({ required: true }) at: Date;
}

export type PharmacyCashCloseDocument = HydratedDocument<PharmacyCashClose>;
export const PharmacyCashCloseSchema = SchemaFactory.createForClass(PharmacyCashClose);
