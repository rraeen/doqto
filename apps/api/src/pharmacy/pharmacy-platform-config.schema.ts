import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ _id: false })
class FeeSlab {
  @Prop({ type: Number, required: true }) upToKm: number;
  @Prop({ type: Number, required: true }) feePaise: number;
}
const FeeSlabSchema = SchemaFactory.createForClass(FeeSlab);
FeeSlabSchema.set('_id', false);

/**
 * Platform-wide pharmacy settings set by the Doqto team (PH-100). One document per `key`;
 * today only `delivery_fees`. Holds no personal data. When no document exists the default
 * slab applies, so the system works before an admin sets anything.
 */
@Schema({ collection: 'pharmacyPlatformConfig', timestamps: true, strict: true })
export class PharmacyPlatformConfig {
  @Prop({ type: String, required: true, unique: true }) key: string;
  @Prop({ type: [FeeSlabSchema], default: [] }) slabs: FeeSlab[];
  @Prop({ type: String, default: null }) updatedBy: string | null;
  /** Dispatch settings (`key` `delivery_dispatch`). Absent means the defaults: run of 8, claim off. */
  @Prop({ type: Number, default: null }) runSize: number | null;
  @Prop({ type: Boolean, default: null }) claimEnabled: boolean | null;
  /** Team session idle timeout in minutes (`key` `admin_security`). Absent means 30. */
  @Prop({ type: Number, default: null }) idleMinutes: number | null;
  /** Hours a rider still sees a patient's phone and street after delivery. Absent means 2. */
  @Prop({ type: Number, default: null }) piiWindowHours: number | null;
}
export type PharmacyPlatformConfigDocument = HydratedDocument<PharmacyPlatformConfig>;
export const PharmacyPlatformConfigSchema = SchemaFactory.createForClass(PharmacyPlatformConfig);
