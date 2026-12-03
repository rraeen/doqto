import type { PlatformSettingValues } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const PLATFORM_SETTINGS_KEY = 'platform';

/**
 * The business values the Doqto team may change while the system runs (AD-06). One document;
 * `null` (or no document) means the current configuration applies. Holds no secrets.
 */
@Schema({ collection: 'platformSettings', timestamps: true, strict: true })
export class PlatformSettingsDoc {
  @Prop({ type: String, required: true, unique: true }) key: string;
  @Prop({ type: String, default: null }) supportPhone: string | null;
  @Prop({ type: String, default: null }) supportEmail: string | null;
  @Prop({ type: Number, default: null }) pharmacyPaymentWindowMinutes: number | null;
  @Prop({ type: Number, default: null }) labPaymentWindowMinutes: number | null;
}
export type PlatformSettingsDocument = HydratedDocument<PlatformSettingsDoc>;
export const PlatformSettingsSchema = SchemaFactory.createForClass(PlatformSettingsDoc);

/** One saved change, with who made it and why. Never edited. */
@Schema({ collection: 'platformSettingsChanges', strict: true })
export class PlatformSettingsChange {
  @Prop({ type: Date, required: true }) at: Date;
  @Prop({ type: String, required: true }) by: string;
  @Prop({ type: String, required: true }) reason: string;
  @Prop({ type: Object, required: true }) before: PlatformSettingValues;
  @Prop({ type: Object, required: true }) after: PlatformSettingValues;
}
export const PlatformSettingsChangeSchema = SchemaFactory.createForClass(PlatformSettingsChange);
PlatformSettingsChangeSchema.index({ at: -1 });
