import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

class AddressPin {
  @Prop({ type: String, enum: ['Point'], required: true }) type: 'Point';
  /** `[lng, lat]`. */
  @Prop({ type: [Number], required: true }) coordinates: [number, number];
}
const AddressPinSchema = SchemaFactory.createForClass(AddressPin);
AddressPinSchema.set('_id', false);

/**
 * A patient's saved delivery address (PH-41). Personal data, kept simple and keyed by `userId` so
 * account deletion can remove or anonymise every row of a user with one query. Orders keep their own
 * copy of an address, so editing or deleting a saved one never changes a past order. At most one
 * address per user is the default (a partial unique index enforces it).
 */
@Schema({ collection: 'pharmacyAddresses', timestamps: true, strict: true })
export class PharmacyAddress {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  @Prop({ required: true }) label: string;
  /** Who receives the order. */
  @Prop({ required: true }) name: string;
  /** E.164. */
  @Prop({ required: true }) phone: string;
  @Prop({ required: true }) line1: string;
  @Prop({ type: String, default: null }) line2: string | null;
  @Prop({ required: true }) city: string;
  @Prop({ required: true }) state: string;
  @Prop({ required: true }) pincode: string;
  @Prop({ type: AddressPinSchema }) location?: AddressPin;
  @Prop({ default: false }) isDefault: boolean;
}
export type PharmacyAddressDocument = HydratedDocument<PharmacyAddress>;
export const PharmacyAddressSchema = SchemaFactory.createForClass(PharmacyAddress);
PharmacyAddressSchema.index({ userId: 1, createdAt: -1 });
// One default per user: a second `isDefault: true` for the same user is refused by the database.
PharmacyAddressSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { isDefault: true }, name: 'one_default_per_user' },
);
