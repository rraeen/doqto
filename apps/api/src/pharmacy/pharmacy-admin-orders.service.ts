import {
  DeliverPharmacyOrderRequestSchema,
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PharmacyAdminOrderListQuerySchema,
  PharmacyReasonRequestSchema,
  type PharmacyAdminOrder,
  type PharmacyAdminOrderPage,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { User } from '../users/user.schema';
import { toAdminOrder, toAdminOrderRow } from './pharmacy-admin-order-presenters';
import { PharmacyInvoice } from './pharmacy-invoice.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

/**
 * Doqto's own delivery and support staff work the orders (PH-50, owner decision D3). The shop has
 * already packed and marked the order `dispatched`; here an admin takes it out for delivery and
 * hands it over against the patient's delivery OTP. Every move goes through the shared transition
 * table as actor `doqto_delivery`, on a fresh read, so a stale or repeated action is `CONFLICT`.
 * Every action is written to the audit log with the admin and the order number (never items,
 * addresses, phones or the OTP). The OTP is checked in constant time; wrong codes are counted
 * atomically and lock the order at `PHARMACY_DELIVERY_OTP_ATTEMPTS` until an admin unlocks it.
 */
@Injectable()
export class PharmacyAdminOrdersService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly ordersService: PharmacyOrdersService,
    private readonly audit: AuditService,
    private readonly ledger: PharmacyLedgerService,
    @InjectModel(PharmacyInvoice.name) private readonly invoices: Model<PharmacyInvoice>,
  ) {}

  // ---- Reads ---------------------------------------------------------------------------------

  async list(rawQuery: unknown): Promise<PharmacyAdminOrderPage> {
    const q = zodCheck(PharmacyAdminOrderListQuerySchema, rawQuery);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyOrder> = {};
    if (q.status) filter.status = q.status;
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ number: rx }, { phone: rx }];
    }
    const [rows, total] = await Promise.all([
      this.orders
        .find(filter)
        // The delivery queue is worked oldest first; everything else newest first.
        .sort(q.status === 'dispatched' ? { updatedAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.orders.countDocuments(filter).exec(),
    ]);
    const page = rows.slice(0, q.limit);
    const names = await this.patientNames(page);
    return {
      items: page.map((o) => toAdminOrderRow(o, names.get(o._id.toHexString()) ?? 'Customer')),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async one(orderId: string): Promise<PharmacyAdminOrder> {
    return this.present(await this.find(orderId));
  }

  // ---- Delivery ------------------------------------------------------------------------------

  /** `dispatched` to `out_for_delivery`: Doqto delivery has collected it from the shop. */
  async outForDelivery(admin: PlatformUser, orderId: string): Promise<PharmacyAdminOrder> {
    const before = await this.find(orderId);
    const after = await this.ordersService.moveTo(before, 'out_for_delivery', 'doqto_delivery', {
      set: { deliveryStaffId: new Types.ObjectId(admin.id) },
    });
    await this.record(admin, 'pharmacy.order_out_for_delivery', before, after);
    return this.present(after);
  }

  /**
   * `out_for_delivery` to `delivered` against the patient's OTP. A wrong code is counted (and
   * locks the order at the limit); a locked order refuses even the right code until it is
   * unlocked. Delivering twice, or two staff at once, is `CONFLICT` for all but one.
   */
  async deliver(admin: PlatformUser, orderId: string, body: unknown): Promise<PharmacyAdminOrder> {
    const { otp } = zodCheck(DeliverPharmacyOrderRequestSchema, body);
    const before = await this.find(orderId);
    if (before.status !== 'out_for_delivery') {
      throw conflict(`This order is ${before.status.replace(/_/g, ' ')}, not out for delivery`);
    }
    if (before.otpLockedAt || (before.otpAttempts ?? 0) >= PHARMACY_DELIVERY_OTP_ATTEMPTS) {
      throw this.locked();
    }
    if (!this.ordersService.verifyDeliveryOtp(before, otp)) {
      throw await this.wrongCode(admin, before);
    }
    const at = new Date();
    const after = await this.ordersService.moveTo(before, 'delivered', 'doqto_delivery', {
      at,
      set: { deliveredAt: at, deliveryStaffId: new Types.ObjectId(admin.id) },
      // Still unlocked at the moment of the update.
      where: { otpLockedAt: null },
    });
    // `moveTo` already brought the pharmacy ledger up to date for a delivered order (PH-60).
    await this.record(admin, 'pharmacy.order_delivered', before, after);
    return this.present(after);
  }

  /** Counts a wrong code atomically; the fifth locks the order. Returns the error to throw. */
  private async wrongCode(
    admin: PlatformUser,
    order: PharmacyOrderDocument,
  ): Promise<AppException> {
    const counted = await this.orders
      .findOneAndUpdate(
        {
          _id: order._id,
          status: 'out_for_delivery',
          otpLockedAt: null,
          otpAttempts: { $lt: PHARMACY_DELIVERY_OTP_ATTEMPTS },
        },
        { $inc: { otpAttempts: 1 } },
        { new: true },
      )
      .exec();
    if (!counted) {
      // Someone locked it, delivered it or moved it in the meantime.
      const fresh = await this.find(order._id.toHexString());
      return fresh.status === 'out_for_delivery'
        ? this.locked()
        : conflict('This order changed. Refresh and try again.');
    }
    const left = PHARMACY_DELIVERY_OTP_ATTEMPTS - counted.otpAttempts;
    if (left > 0) {
      return new AppException(
        HttpStatus.BAD_REQUEST,
        'OTP_INVALID',
        'That delivery code is not right',
        {
          attemptsLeft: left,
        },
      );
    }
    const locked = await this.orders
      .findOneAndUpdate(
        { _id: order._id, otpLockedAt: null },
        { $set: { otpLockedAt: new Date() } },
        { new: true },
      )
      .exec();
    if (locked) await this.record(admin, 'pharmacy.order_otp_locked', counted, locked);
    return this.locked();
  }

  private locked(): AppException {
    return new AppException(
      HttpStatus.BAD_REQUEST,
      'OTP_LOCKED',
      'Too many wrong delivery codes. A supervisor must unlock this order first.',
      { attemptsLeft: 0 },
    );
  }

  /** A supervisor lets the code be tried again (with a reason, audit-logged). */
  async unlockOtp(
    admin: PlatformUser,
    orderId: string,
    body: unknown,
  ): Promise<PharmacyAdminOrder> {
    const { reason } = zodCheck(PharmacyReasonRequestSchema, body);
    const before = await this.find(orderId);
    if (before.status !== 'out_for_delivery') throw conflict('This order is not out for delivery');
    if (!before.otpLockedAt) throw conflict('This order is not locked');
    const after = await this.orders
      .findOneAndUpdate(
        { _id: before._id, status: 'out_for_delivery', otpLockedAt: { $ne: null } },
        { $set: { otpAttempts: 0, otpLockedAt: null } },
        { new: true },
      )
      .exec();
    if (!after) throw conflict('This order changed. Refresh and try again.');
    await this.record(admin, 'pharmacy.order_otp_unlock', before, after, reason);
    return this.present(after);
  }

  /** Force-cancel (a failed delivery, or support): stock returns and a paid order is refunded. */
  async cancel(admin: PlatformUser, orderId: string, body: unknown): Promise<PharmacyAdminOrder> {
    const { reason } = zodCheck(PharmacyReasonRequestSchema, body);
    const before = await this.find(orderId);
    const after = await this.ordersService.release(before, 'cancelled', 'doqto_delivery', reason);
    await this.record(admin, 'pharmacy.order_cancel', before, after, reason);
    return this.present(after);
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async find(orderId: string): Promise<PharmacyOrderDocument> {
    const found = isValidObjectId(orderId) ? await this.orders.findById(orderId).exec() : null;
    if (!found) throw AppException.notFound('Order not found');
    return found;
  }

  /** Who did what to which order. Only ids, the order number, statuses and the reason: no items, addresses or phones. */
  private record(
    admin: PlatformUser,
    action: string,
    before: PharmacyOrderDocument,
    after: PharmacyOrderDocument,
    reason?: string,
  ): Promise<void> {
    return this.audit.record({
      actorUserId: admin.id,
      action,
      entity: 'pharmacyOrder',
      entityId: after._id,
      before: { status: before.status },
      after: {
        status: after.status,
        number: after.number,
        unitId: after.unitId.toHexString(),
        ...(reason ? { reason } : {}),
      },
    });
  }

  private async present(o: PharmacyOrderDocument): Promise<PharmacyAdminOrder> {
    const [names, entries, invoice] = await Promise.all([
      this.patientNames([o]),
      this.ledger.entriesFor(o._id),
      this.invoices.findOne({ orderId: o._id }, { number: 1 }).lean().exec(),
    ]);
    return toAdminOrder(o, names.get(o._id.toHexString()) ?? 'Customer', {
      ledger: entries,
      invoiceNumber: invoice?.number ?? null,
    });
  }

  private async patientNames(rows: readonly PharmacyOrderDocument[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const missing: PharmacyOrderDocument[] = [];
    for (const o of rows) {
      const name = (o.address as { name?: string } | null)?.name;
      if (name) out.set(o._id.toHexString(), name);
      else missing.push(o);
    }
    if (missing.length > 0) {
      const people = await this.users
        .find({ _id: { $in: missing.map((o) => o.userId) } }, { name: 1 })
        .exec();
      const byId = new Map(people.map((u) => [u._id.toHexString(), u.name]));
      for (const o of missing) {
        const name = byId.get(o.userId.toHexString());
        if (name) out.set(o._id.toHexString(), name);
      }
    }
    return out;
  }
}
