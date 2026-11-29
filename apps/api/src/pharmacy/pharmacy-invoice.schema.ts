import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import type { InvoiceLine, TaxByRate } from './pharmacy-invoice-math';

/** Everything printed on an invoice, copied when it is first made so it never changes after. */
export interface InvoiceSnapshot {
  shop: {
    name: string;
    addressLine: string;
    city: string;
    state: string;
    pincode: string;
    gstNumber: string | null;
    licenceNumber: string;
  };
  buyer: { name: string | null; addressLines: string[]; state: string | null };
  /** IST `YYYY-MM-DD` the order was delivered: the invoice date. */
  deliveredOn: string;
  lines: InvoiceLine[];
  taxByRate: TaxByRate[];
  /** Sale inside the shop's state: CGST and SGST; otherwise IGST. */
  intraState: boolean;
  itemsPaise: number;
  taxablePaise: number;
  gstPaise: number;
  /** No GST on it in this version (the cart has none). */
  deliveryFeePaise: number;
  totalPaise: number;
}

/**
 * The tax invoice of a delivered order (PH-63). One per order (unique `orderId`). The serial is
 * unique per shop and financial year: a number exists only because the invoice that carries it was
 * stored, so a failed or repeated attempt can never leave a gap. Holds the patient's name and
 * address (it is a tax record, kept for the legal period; `userId` lets account deletion find it).
 * Nothing in this module logs it.
 */
@Schema({ collection: 'pharmacyInvoices', timestamps: false, strict: true })
export class PharmacyInvoice {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'PharmacyOrder', required: true }) orderId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  @Prop({ required: true }) orderNumber: string;
  @Prop({ required: true }) number: string;
  /** Financial year, `2026-27`. */
  @Prop({ required: true }) fy: string;
  @Prop({ required: true, min: 1 }) seq: number;
  @Prop({ required: true }) issuedAt: Date;
  @Prop({ type: Object, required: true }) snapshot: InvoiceSnapshot;
}
export type PharmacyInvoiceDocument = HydratedDocument<PharmacyInvoice>;
export const PharmacyInvoiceSchema = SchemaFactory.createForClass(PharmacyInvoice);
PharmacyInvoiceSchema.index({ orderId: 1 }, { unique: true });
PharmacyInvoiceSchema.index({ unitId: 1, number: 1 }, { unique: true });
PharmacyInvoiceSchema.index({ unitId: 1, fy: 1, seq: 1 }, { unique: true });
PharmacyInvoiceSchema.index({ unitId: 1, 'snapshot.deliveredOn': 1 });
PharmacyInvoiceSchema.index({ userId: 1 });
