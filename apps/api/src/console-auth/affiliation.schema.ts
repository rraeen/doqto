import {
  AFFILIATION_SIDES,
  AFFILIATION_STATUSES,
  FRONT_DESK_LEVELS,
  type AffiliationSide,
  type AffiliationStatus,
  type FrontDeskLevel,
} from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * A doctor works at a Hospital / Clinic's place (ADR 0009). Never deleted: ending a link keeps the
 * record. At most one link per doctor and place can be open (invited, requested or active).
 */
@Schema({ collection: 'affiliations', timestamps: true, strict: true })
export class AffiliationDoc {
  @Prop({ type: Types.ObjectId, ref: 'Doctor', required: true }) doctorId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) doctorUnitId: Types.ObjectId;
  /** The place (a record of `clinics`) where the doctor sees patients for this link. */
  @Prop({ type: Types.ObjectId, ref: 'Clinic', required: true }) placeId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) facilityUnitId: Types.ObjectId;
  @Prop({ type: String, enum: AFFILIATION_STATUSES, required: true }) status: AffiliationStatus;
  /** True while the link is invited, requested or active: the unique index uses it. */
  @Prop({ required: true }) open: boolean;
  @Prop({ type: String, enum: AFFILIATION_SIDES, required: true }) initiatedBy: AffiliationSide;
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true })
  initiatedByAccountId: Types.ObjectId;
  /** What the clinic calls the doctor. */
  @Prop() title?: string;
  /** What the clinic's front desk may do for this doctor here; the doctor decides. */
  @Prop({ type: String, enum: FRONT_DESK_LEVELS, default: 'none' }) frontDesk: FrontDeskLevel;
  @Prop() respondedAt?: Date;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) respondedByAccountId?: Types.ObjectId;
  @Prop() endedAt?: Date;
  @Prop({ type: String, enum: AFFILIATION_SIDES }) endedBy?: AffiliationSide;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) endedByAccountId?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export type AffiliationDocument = HydratedDocument<AffiliationDoc>;
export const AffiliationSchema = SchemaFactory.createForClass(AffiliationDoc);
// One open link per doctor and place.
AffiliationSchema.index(
  { doctorId: 1, placeId: 1 },
  { unique: true, partialFilterExpression: { open: true } },
);
AffiliationSchema.index({ facilityUnitId: 1, status: 1 });
AffiliationSchema.index({ doctorUnitId: 1, status: 1 });
AffiliationSchema.index({ placeId: 1, status: 1 });
