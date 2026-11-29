import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false })
class CartItem {
  @Prop({ type: Types.ObjectId, ref: 'PharmacyProduct', required: true }) productId: Types.ObjectId;
  @Prop({ required: true, min: 1 }) qty: number;
}
const CartItemSchema = SchemaFactory.createForClass(CartItem);

/** Carts that nobody touched for this long are removed. */
export const PHARMACY_CART_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * A patient's pharmacy cart: one per patient, products of one shop only (D1). It stores only
 * product ids and quantities, never prices or stock: both are read fresh every time the cart is
 * read, and the order stores the price at purchase time. The cart never reserves stock.
 */
@Schema({ collection: 'pharmacyCarts', timestamps: true, strict: true })
export class PharmacyCart {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  /** The shop (its pharmacy unit) every line belongs to. */
  @Prop({ type: Types.ObjectId, ref: 'Unit', required: true }) unitId: Types.ObjectId;
  @Prop({ type: [CartItemSchema], default: [] }) items: CartItem[];
}
export type PharmacyCartDocument = HydratedDocument<PharmacyCart>;
export const PharmacyCartSchema = SchemaFactory.createForClass(PharmacyCart);
PharmacyCartSchema.index({ userId: 1 }, { unique: true });
PharmacyCartSchema.index({ updatedAt: 1 }, { expireAfterSeconds: PHARMACY_CART_TTL_SECONDS });
