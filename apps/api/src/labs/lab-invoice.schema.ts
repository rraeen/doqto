import type { LabPaymentMethod, LabPaymentMode } from '@doqto/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** Everything printed on a lab invoice, copied when it is made so it never changes after. */
export interface LabInvoiceSnapshot {
  lab: { name: string; address: string; city: string };
  patientName: string;
  /** IST `YYYY-MM-DD` the payment was received: the invoice date. */
  issuedOn: string;
  lines: { name: string; pricePaise: number }[];
  adjustmentPaise: number;
  totalPaise: number;
  paymentMethod: LabPaymentMethod;
  paymentMode: LabPaymentMode | null;
  taxPercent: number;
  taxPaise: number;
  taxablePaise: number;
}

/**
 * The invoice of a paid lab booking (LB-38), the pharmacy design (PH-63). One per booking (unique
 * `bookingId`). The serial is unique per lab and financial year and is claimed only by storing the
 * invoice that carries it, so a failed or repeated attempt never leaves a gap. Holds the patient's
 * name (a tax record, kept for the legal period); nothing logs it.
 */
@Schema({ collection: 'labInvoices', timestamps: false, strict: true })
export class LabInvoiceRecord {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'LabBooking', required: true }) bookingId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) patientUserId: Types.ObjectId;
  @Prop({ required: true }) bookingCode: string;
  @Prop({ required: true }) number: string;
  /** Financial year, `2026-27`. */
  @Prop({ required: true }) fy: string;
  @Prop({ required: true, min: 1 }) seq: number;
  @Prop({ required: true }) issuedAt: Date;
  @Prop({ type: Object, required: true }) snapshot: LabInvoiceSnapshot;
}
export type LabInvoiceDocument = HydratedDocument<LabInvoiceRecord>;
export const LabInvoiceSchema = SchemaFactory.createForClass(LabInvoiceRecord);
LabInvoiceSchema.index({ bookingId: 1 }, { unique: true });
LabInvoiceSchema.index({ unitId: 1, number: 1 }, { unique: true });
LabInvoiceSchema.index({ unitId: 1, fy: 1, seq: 1 }, { unique: true });
LabInvoiceSchema.index({ patientUserId: 1 });
