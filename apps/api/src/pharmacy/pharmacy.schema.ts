import {
  PHARMACY_MOVEMENT_REASONS,
  PHARMACY_PRODUCT_FORMS,
  type PharmacyDeliveryArea,
  type PharmacyGstPercent,
  type PharmacyMovementReason,
  type PharmacyProductForm,
} from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false })
class GeoPoint {
  @Prop({ type: String, enum: ['Point'], required: true }) type: 'Point';
  /** `[lng, lat]` (GeoJSON order, for the 2dsphere index). */
  @Prop({ type: [Number], required: true }) coordinates: [number, number];
}
const GeoPointSchema = SchemaFactory.createForClass(GeoPoint);

@Schema({ _id: false })
class HoursBlock {
  /** 0 is Sunday. */
  @Prop({ required: true }) day: number;
  /** `HH:mm`, IST. */
  @Prop({ required: true }) start: string;
  @Prop({ required: true }) end: string;
}
const HoursBlockSchema = SchemaFactory.createForClass(HoursBlock);

@Schema({ _id: false })
class DeliverySettings {
  @Prop({ default: false }) enabled: boolean;
  /** `{ type: 'pincodes', pincodes }` or `{ type: 'radius', radiusKm }`. */
  @Prop({ type: Object, required: true }) area: PharmacyDeliveryArea;
  @Prop({ default: 0 }) feePaise: number;
  @Prop({ type: Number, default: null }) freeAbovePaise: number | null;
  @Prop({ default: 0 }) minOrderPaise: number;
  @Prop({ default: 60 }) etaMinutes: number;
  @Prop({ type: String, default: null }) cutoffTime: string | null;
}
const DeliverySettingsSchema = SchemaFactory.createForClass(DeliverySettings);

@Schema({ _id: false })
class Licence {
  @Prop({ required: true }) number: string;
  @Prop({ type: String, default: null }) documentUrl: string | null;
}
const LicenceSchema = SchemaFactory.createForClass(Licence);

/**
 * The patient-facing shop of an approved pharmacy unit (PH-12 writes it on approval).
 * Money is integer paise. `commissionPercent` is set by Doqto only.
 */
@Schema({ collection: 'pharmacyShops', timestamps: true, strict: true })
export class PharmacyShop {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  /** Unique; never changes once created. */
  @Prop({ required: true }) slug: string;
  @Prop({ required: true }) name: string;
  @Prop({ type: String, default: null }) logoUrl: string | null;
  /** Empty until the owner completes the profile (the application has no phone or state). */
  @Prop({ type: String, default: '' }) phone: string;
  @Prop({ type: String, default: null }) about: string | null;
  @Prop({ required: true }) addressLine: string;
  @Prop({ type: String, default: null }) area: string | null;
  @Prop({ required: true }) city: string;
  @Prop({ type: String, default: '' }) state: string;
  @Prop({ type: String, default: '' }) pincode: string;
  /** The zone this PIN code belongs to. Null when no zone covers it (ZN-02). */
  @Prop({ type: String, default: null }) zoneId: string | null;
  /** Set when a super admin chose the zone, so a later PIN edit does not overwrite it. */
  @Prop({ default: false }) zoneLocked: boolean;
  @Prop({ type: GeoPointSchema, default: undefined }) location?: GeoPoint;
  @Prop({ type: String, default: null }) gstNumber: string | null;
  @Prop({ type: LicenceSchema, required: true }) licence: Licence;
  @Prop({ type: [HoursBlockSchema], default: [] }) hours: HoursBlock[];
  @Prop({ type: DeliverySettingsSchema, required: true }) delivery: DeliverySettings;
  @Prop({ default: true }) pickupEnabled: boolean;
  @Prop({ default: true }) codEnabled: boolean;
  @Prop({ default: 0 }) commissionPercent: number;
  @Prop({ default: false }) isOpen: boolean;
  /** Shown to patients. Off when the unit is suspended. */
  @Prop({ default: false }) isListed: boolean;
  @Prop({ default: false }) isDemo: boolean;
  /** Set by Doqto (PH-64). While set the shop stays unlisted and `publish` does not re-list it. */
  @Prop({ type: Date }) suspendedAt?: Date;
  @Prop({ type: String }) suspendedReason?: string;
}
export type PharmacyShopDocument = HydratedDocument<PharmacyShop>;
export const PharmacyShopSchema = SchemaFactory.createForClass(PharmacyShop);
PharmacyShopSchema.index({ slug: 1 }, { unique: true });
PharmacyShopSchema.index({ unitId: 1 }, { unique: true });
PharmacyShopSchema.index({ location: '2dsphere' });
PharmacyShopSchema.index({ isListed: 1, city: 1 });

@Schema({ collection: 'pharmacyCategories', timestamps: true, strict: true })
export class PharmacyCategory {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) slug: string;
  @Prop({ default: 0 }) order: number;
  @Prop({ default: true }) active: boolean;
}
export type PharmacyCategoryDocument = HydratedDocument<PharmacyCategory>;
export const PharmacyCategorySchema = SchemaFactory.createForClass(PharmacyCategory);
PharmacyCategorySchema.index({ unitId: 1, slug: 1 }, { unique: true });
PharmacyCategorySchema.index({ unitId: 1, order: 1 });

@Schema({ _id: false })
class Batch {
  @Prop({ required: true }) batchNo: string;
  /** IST day, `YYYY-MM-DD`. */
  @Prop({ required: true }) expiry: string;
  @Prop({ required: true }) qty: number;
}
const BatchSchema = SchemaFactory.createForClass(Batch);

@Schema({ collection: 'pharmacyProducts', timestamps: true, strict: true })
export class PharmacyProduct {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'PharmacyCategory' }) categoryId?: Types.ObjectId;
  /** The shop's own code; imports match on it. */
  @Prop({ type: String }) sku?: string;
  @Prop({ required: true }) name: string;
  @Prop({ type: String }) brand?: string;
  @Prop({ type: String }) generic?: string;
  @Prop({ type: String }) strength?: string;
  @Prop({ type: String, enum: PHARMACY_PRODUCT_FORMS, required: true }) form: PharmacyProductForm;
  @Prop({ type: String }) packSize?: string;
  @Prop({ type: [String], default: [] }) images: string[];
  @Prop({ type: String }) description?: string;
  @Prop({ required: true }) mrpPaise: number;
  @Prop({ required: true }) pricePaise: number;
  @Prop({ type: Number, enum: [0, 5, 12, 18, 28], default: 12 }) gstPercent: PharmacyGstPercent;
  @Prop({ type: String }) hsn?: string;
  @Prop({ default: false }) prescriptionRequired: boolean;
  @Prop({ default: 0, min: 0 }) stock: number;
  @Prop({ default: 5 }) lowStockAt: number;
  @Prop({ type: [BatchSchema], default: [] }) batches: Batch[];
  @Prop({ default: true }) active: boolean;
  /**
   * Hidden by the Doqto team (PH-23). The product is also `active: false`, so every patient-side
   * filter already leaves it out; the shop cannot turn it back on. `adminHiddenPrevActive` is
   * what `active` was before, restored when the team puts the product back.
   */
  @Prop({ type: Date }) adminHiddenAt?: Date;
  @Prop({ type: String }) adminHiddenReason?: string;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) adminHiddenBy?: Types.ObjectId;
  @Prop({ type: Boolean }) adminHiddenPrevActive?: boolean;
  @Prop({ default: false }) isDemo: boolean;
}
export type PharmacyProductDocument = HydratedDocument<PharmacyProduct>;
export const PharmacyProductSchema = SchemaFactory.createForClass(PharmacyProduct);
PharmacyProductSchema.index({ unitId: 1, active: 1 });
PharmacyProductSchema.index({ unitId: 1, categoryId: 1 });
PharmacyProductSchema.index(
  { name: 'text', brand: 'text', generic: 'text' },
  { name: 'pharmacy_product_text', weights: { name: 5, brand: 3, generic: 2 } },
);
// A SKU is unique inside one shop; products without one are not constrained.
PharmacyProductSchema.index(
  { unitId: 1, sku: 1 },
  { unique: true, partialFilterExpression: { sku: { $type: 'string' } } },
);

/** One change to a product's stock. Never edited; the count on the product is the sum. */
@Schema({
  collection: 'stockMovements',
  timestamps: { createdAt: false, updatedAt: false },
  strict: true,
})
export class StockMovement {
  @Prop({ type: Types.ObjectId, ref: 'PharmacyProduct', required: true }) productId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) delta: number;
  @Prop({ required: true, min: 0 }) stockAfter: number;
  @Prop({ type: String, enum: PHARMACY_MOVEMENT_REASONS, required: true })
  reason: PharmacyMovementReason;
  @Prop({ type: String }) note?: string;
  /** Set when the movement came from an order (phase 3). */
  @Prop({ type: Types.ObjectId }) orderId?: Types.ObjectId;
  /** The account that did it; absent for the system. */
  @Prop({ type: Types.ObjectId, ref: 'Account' }) actorAccountId?: Types.ObjectId;
  @Prop({ type: String }) actorName?: string;
  @Prop({ required: true, default: () => new Date() }) at: Date;
}
export type StockMovementDocument = HydratedDocument<StockMovement>;
export const StockMovementSchema = SchemaFactory.createForClass(StockMovement);
StockMovementSchema.index({ productId: 1, at: -1 });

/** One change of a shop's commission percent (PH-64). Holds no personal data of patients. */
@Schema({ collection: 'pharmacyCommissionHistory', timestamps: true, strict: true })
export class PharmacyCommissionHistory {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) percent: number;
  @Prop({ required: true }) previousPercent: number;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) changedBy?: Types.ObjectId;
  @Prop({ type: String }) note?: string;
}
export type PharmacyCommissionHistoryDocument = HydratedDocument<PharmacyCommissionHistory>;
export const PharmacyCommissionHistorySchema =
  SchemaFactory.createForClass(PharmacyCommissionHistory);
PharmacyCommissionHistorySchema.index({ unitId: 1, createdAt: -1 });
