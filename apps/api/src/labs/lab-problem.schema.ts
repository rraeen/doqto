import { LAB_PROBLEM_KINDS, LAB_PROBLEM_STATUSES } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * A problem a patient reported on a finished lab booking (LB-22). It holds ids, the booking code
 * and a fixed reason only: never a test name, a result or the patient's name. Keyed by `userId` so
 * account deletion can find it.
 */
@Schema({ collection: 'labProblems', timestamps: true, strict: true })
export class LabProblem {
  @Prop({ type: Types.ObjectId, ref: 'LabBooking', required: true }) bookingId: Types.ObjectId;
  @Prop({ required: true }) bookingCode: string;
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ required: true }) labName: string;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  @Prop({ type: String, enum: LAB_PROBLEM_KINDS, required: true })
  kind: (typeof LAB_PROBLEM_KINDS)[number];
  @Prop({ type: String, enum: LAB_PROBLEM_STATUSES, default: 'open' })
  status: (typeof LAB_PROBLEM_STATUSES)[number];
  /** What support wrote when closing it. */
  @Prop({ type: String, default: null }) resolutionNote: string | null;
  @Prop({ type: Date, default: null }) resolvedAt: Date | null;
  @Prop({ type: Types.ObjectId, ref: 'Account', default: null }) resolvedBy: Types.ObjectId | null;
}
export type LabProblemDocument = HydratedDocument<LabProblem>;
export const LabProblemSchema = SchemaFactory.createForClass(LabProblem);
// One open report per booking and reason.
LabProblemSchema.index(
  { bookingId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { status: 'open' }, name: 'one_open_per_booking_kind' },
);
LabProblemSchema.index({ status: 1, createdAt: 1 });
LabProblemSchema.index({ unitId: 1, createdAt: -1 });
LabProblemSchema.index({ userId: 1 });
