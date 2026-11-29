import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { conflict } from '../appointments/booking.service';
import { PharmacyAddress } from './pharmacy-address.schema';
import { PharmacyCart } from './pharmacy-cart.schema';
import { PharmacyDispute } from './pharmacy-dispute.schema';
import { PharmacyOrder } from './pharmacy-order.schema';

/** Statuses where the order is still moving (not delivered, rejected, cancelled or expired). */
export const OPEN_ORDER_STATUSES = [
  'payment_pending',
  'placed',
  'accepted',
  'packed',
  'dispatched',
  'out_for_delivery',
  'ready_for_pickup',
] as const;

export const ANONYMISED_NAME = 'Deleted patient';
export const ANONYMISED_PHONE = 'deleted';

/**
 * What account deletion does to pharmacy data (PH-94, ADR 0011 "Data kept"). Deletion is blocked
 * while any order is open; then the patient's orders lose their personal data (name, phone,
 * address copy, note) but keep items, totals, payment and status history, the ledger and the
 * invoices stay untouched (tax records), and saved addresses and the cart are deleted.
 * Nothing here logs personal data, and errors name only a count.
 */
@Injectable()
export class PharmacyAccountDeletionService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyDispute.name) private readonly disputes: Model<PharmacyDispute>,
    @InjectModel(PharmacyAddress.name) private readonly addresses: Model<PharmacyAddress>,
    @InjectModel(PharmacyCart.name) private readonly carts: Model<PharmacyCart>,
  ) {}

  /** Throws a 409 naming how many orders are open, never which ones or what is in them. */
  async assertNoOpenOrders(userId: Types.ObjectId): Promise<void> {
    const openOrderIds = new Set<string>();
    const rows = await this.orders
      .find(
        {
          userId,
          $or: [
            { status: { $in: OPEN_ORDER_STATUSES } },
            { 'partialFill.status': 'awaiting_patient' },
            { 'dispute.status': 'open' },
          ],
        },
        { _id: 1 },
      )
      .lean()
      .exec();
    for (const r of rows) openOrderIds.add(r._id.toHexString());
    const disputes = await this.disputes
      .find({ userId, status: 'open' }, { orderId: 1 })
      .lean()
      .exec();
    for (const d of disputes) openOrderIds.add(d.orderId.toHexString());
    if (openOrderIds.size > 0) {
      const n = openOrderIds.size;
      throw conflict(
        `You have ${n} open pharmacy ${n === 1 ? 'order' : 'orders'}. Wait for ${n === 1 ? 'it' : 'them'} to finish, or cancel before deleting your account.`,
      );
    }
  }

  /** Call after `assertNoOpenOrders`. Idempotent. */
  async anonymise(userId: Types.ObjectId): Promise<void> {
    await this.orders.updateMany({ userId }, { $set: { phone: ANONYMISED_PHONE } }).exec();
    await this.orders
      .updateMany(
        { userId, address: { $ne: null } },
        { $set: { address: { name: ANONYMISED_NAME, anonymised: true } } },
      )
      .exec();
    await this.orders
      .updateMany({ userId, note: { $ne: null } }, { $set: { note: 'deleted' } })
      .exec();
    await this.addresses.deleteMany({ userId }).exec();
    await this.carts.deleteMany({ userId }).exec();
  }
}
