import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** A doctor a patient saved. One row per patient and doctor. */
@Schema({
  collection: 'favourites',
  timestamps: { createdAt: true, updatedAt: false },
  strict: true,
})
export class Favourite {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Doctor', required: true }) doctorId: Types.ObjectId;
  createdAt: Date;
}
export type FavouriteDocument = HydratedDocument<Favourite>;
export const FavouriteSchema = SchemaFactory.createForClass(Favourite);
FavouriteSchema.index({ userId: 1, doctorId: 1 }, { unique: true });
FavouriteSchema.index({ userId: 1, createdAt: -1 });
