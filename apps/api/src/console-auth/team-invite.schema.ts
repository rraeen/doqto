import type { PlatformRole } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** One invitation onto the Doqto team. Only the hash of the link token is stored. */
@Schema({ collection: 'teamInvites', timestamps: true, strict: true })
export class TeamInvite {
  /** Lower-cased email, or an E.164 phone. */
  @Prop({ required: true }) identifier: string;
  @Prop({ type: String, enum: ['email', 'phone'], required: true }) channel: 'email' | 'phone';
  @Prop({ type: [String], required: true }) roles: PlatformRole[];
  @Prop({ type: Object, required: true }) scope: {
    mode: 'all' | 'scoped';
    zoneIds: string[];
    shopUnitIds: string[];
  };
  @Prop({ required: true }) tokenHash: string;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true }) createdBy: Types.ObjectId;
  @Prop() usedAt?: Date;
  @Prop({ type: Types.ObjectId, ref: 'Account' }) usedByAccountId?: Types.ObjectId;
  @Prop() cancelledAt?: Date;
}

export type TeamInviteDocument = HydratedDocument<TeamInvite>;
export const TeamInviteSchema = SchemaFactory.createForClass(TeamInvite);
TeamInviteSchema.index({ tokenHash: 1 }, { unique: true });
// A partial index cannot use `$exists: false` (the server rewrites it to `$not`). Equality to
// null covers a missing field, so one open invite per identifier is still unique.
TeamInviteSchema.index(
  { identifier: 1 },
  {
    unique: true,
    partialFilterExpression: { usedAt: null, cancelledAt: null },
  },
);
