import { FACILITY_TYPES, type FacilityType } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * The public listing of an approved Hospital / Clinic (ADR 0009). It is written when Doqto approves
 * the service and kept in step with it, never edited by hand. The places where patients are seen
 * are records of the `clinics` collection that point back here through `unitId`.
 */
@Schema({ collection: 'facilities', timestamps: true, strict: true })
export class Facility {
  /** The approved service (unit) this listing comes from. */
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** `name-city`, unique; it never changes once the facility has been listed. */
  @Prop({ required: true }) slug: string;
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ type: String, enum: FACILITY_TYPES, required: true }) type: FacilityType;
  @Prop() about?: string;
  @Prop() phone?: string;
  /** Lower case, for matching; `cityLabel` is how it is written. */
  @Prop({ required: true }) city: string;
  @Prop({ required: true }) cityLabel: string;
  @Prop({ required: true }) state: string;
  @Prop() area?: string;
  @Prop({ required: true }) addressLine: string;
  @Prop({ required: true }) pincode: string;
  @Prop() photoKey?: string;
  @Prop() photoUrl?: string;
  /** The places (records of `clinics`) this facility owns. */
  @Prop({ type: [Types.ObjectId], ref: 'Clinic', default: [] }) placeIds: Types.ObjectId[];
  /** True while the service is approved. Patients only see listed facilities. */
  @Prop({ default: false }) isListed: boolean;
  /** Doqto's suspension (AD-02). While set the facility is never listed, whatever is approved. */
  @Prop() adminSuspendedAt?: Date;
  @Prop() adminSuspendedReason?: string;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) adminSuspendedBy?: Types.ObjectId;
  @Prop({ default: false }) isDemo: boolean;

  createdAt: Date;
  updatedAt: Date;
}

export type FacilityDocument = HydratedDocument<Facility>;
export const FacilitySchema = SchemaFactory.createForClass(Facility);
FacilitySchema.index({ unitId: 1 }, { unique: true });
FacilitySchema.index({ slug: 1 }, { unique: true });
FacilitySchema.index({ isListed: 1, city: 1 });
