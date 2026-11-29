import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** A service area made of PIN codes (ZN-01). A PIN code belongs to at most one zone. */
@Schema({ collection: 'zones', timestamps: true, strict: true })
export class Zone {
  @Prop({ required: true, trim: true }) name: string;
  /** Lower-cased name, so names are unique regardless of case. */
  @Prop({ required: true }) nameKey: string;
  @Prop({ required: true, trim: true }) city: string;
  @Prop({ type: [String], default: [] }) pincodes: string[];
  @Prop({ default: true }) active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ZoneDocument = HydratedDocument<Zone>;
export const ZoneSchema = SchemaFactory.createForClass(Zone);
ZoneSchema.index({ nameKey: 1 }, { unique: true });
ZoneSchema.index({ pincodes: 1 });
