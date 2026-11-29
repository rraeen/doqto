import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export const LEDGER_TYPES = ['sale', 'delivery_fee', 'commission', 'refund'] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

/**
 * One money movement of one order (PH-60). Signed integer paise, from Doqto's side of the
 * account (D4: Doqto collects, then pays the shop after delivery): `sale` and `delivery_fee` are
 * what the patient paid, `refund` and `commission` are negative. It holds no patient, address or
 * medicine data: only ids, the order number, amounts and a small `meta` of numbers.
 */
@Schema({ collection: 'pharmacyLedger', timestamps: false, strict: true })
export class PharmacyLedgerEntry {
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'PharmacyOrder', required: true }) orderId: Types.ObjectId;
  @Prop({ required: true }) orderNumber: string;
  @Prop({ type: String, enum: LEDGER_TYPES, required: true }) type: LedgerType;
  /**
   * Makes one entry of a type unique per order: `sale`, `fee`, `commission`, or the refund's own
   * key (`full`, or the key of a partial refund). A replay finds the entry and writes nothing.
   */
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) amountPaise: number;
  /** When the money moved (payment time, delivery time, refund time). */
  @Prop({ required: true }) at: Date;
  /** Set when the order is delivered (the shop is paid after delivery); never for an order that never was. */
  @Prop({ type: Date, default: null }) eligibleAt: Date | null;
  /** The settlement statement this entry was paid in (PH-62). */
  @Prop({ type: Types.ObjectId, default: null }) settlementId: Types.ObjectId | null;
  /** Numbers only, for example the commission percent in force: never names, text or addresses. */
  @Prop({ type: Object, default: {} }) meta: Record<string, number>;
}
export type PharmacyLedgerDocument = HydratedDocument<PharmacyLedgerEntry>;
export const PharmacyLedgerSchema = SchemaFactory.createForClass(PharmacyLedgerEntry);
PharmacyLedgerSchema.index({ unitId: 1, at: 1 });
PharmacyLedgerSchema.index({ settlementId: 1 });
// A replay (webhook, retry of a refund key, a second delivery call) can never write twice.
PharmacyLedgerSchema.index({ orderId: 1, type: 1, key: 1 }, { unique: true });
// What is owed to a shop and not yet settled.
PharmacyLedgerSchema.index({ unitId: 1, eligibleAt: 1, settlementId: 1 });
