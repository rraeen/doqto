import {
  PHARMACY_PICKUP_CODE_ATTEMPTS,
  PickedUpPharmacyOrderRequestSchema,
  PharmacyReasonRequestSchema,
  PharmacyShopOrderListQuerySchema,
  type PharmacyShopOrder,
  type PharmacyShopOrderPage,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { User } from '../users/user.schema';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { toShopOrder, toShopOrderRow } from './pharmacy-order-presenters';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Member = Awaited<ReturnType<typeof pharmacyScope>>;

/**
 * The shop's order inbox in the console (PH-46). Scoped to the shop of the workspace: an order of
 * another shop is `NOT_FOUND`. The shop sees an order only once it is paid (an unpaid or expired
 * `payment_pending` order never shows). Every move reads the order fresh and goes through
 * `PharmacyOrdersService.moveTo` or `release`, so the shared transition table decides and a stale
 * read is `CONFLICT`. The shop only marks an order ready for Doqto delivery (`dispatch`): no rider,
 * no delivery OTP here.
 */
@Injectable()
export class PharmacyShopOrdersService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly workspaces: WorkspacesService,
    private readonly ordersService: PharmacyOrdersService,
  ) {}

  // ---- Reads ---------------------------------------------------------------------------------

  async list(accountId: string, unitId: string, query: unknown): Promise<PharmacyShopOrderPage> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.ordersRead);
    const q = zodCheck(PharmacyShopOrderListQuerySchema, query);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyOrder> = {
      unitId: new Types.ObjectId(unitId),
      // Paid orders, and cash on delivery orders (placed with no payment yet; PH-101).
      $nor: [{ 'payment.method': 'online', 'payment.paidAt': null }],
    };
    if (q.status) filter.status = q.status;
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ number: rx }, { phone: rx }];
    }
    const [rows, total] = await Promise.all([
      this.orders
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.orders.countDocuments(filter).exec(),
    ]);
    const page = rows.slice(0, q.limit);
    const names = await this.patientNames(page);
    return {
      items: page.map((o) => toShopOrderRow(o, names.get(o._id.toHexString()) ?? 'Customer')),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async one(accountId: string, unitId: string, orderId: string): Promise<PharmacyShopOrder> {
    const ws = await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.ordersRead);
    return this.present(await this.mine(unitId, orderId), ws);
  }

  // ---- Moves ---------------------------------------------------------------------------------

  accept(accountId: string, unitId: string, orderId: string): Promise<PharmacyShopOrder> {
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, (o) =>
      this.ordersService.moveTo(o, 'accepted', 'shop'),
    );
  }

  /** The reason is shown to the patient. A paid order is restocked and refunded (`release`). */
  async reject(
    accountId: string,
    unitId: string,
    orderId: string,
    body: unknown,
  ): Promise<PharmacyShopOrder> {
    const { reason } = zodCheck(PharmacyReasonRequestSchema, body);
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, (o) =>
      this.ordersService.release(o, 'rejected', 'shop', reason),
    );
  }

  pack(accountId: string, unitId: string, orderId: string): Promise<PharmacyShopOrder> {
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, (o) => {
      if (o.partialFill?.status === 'awaiting_patient') {
        throw new AppException(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'The patient has not answered about the unavailable items yet',
        );
      }
      // Checked again in the update itself, so an item marked a moment ago also stops the packing.
      return this.ordersService.moveTo(o, 'packed', 'shop', {
        where: { 'partialFill.status': { $ne: 'awaiting_patient' } },
      });
    });
  }

  /** Packed to dispatched = ready for Doqto delivery to collect. Delivery orders only. */
  dispatch(accountId: string, unitId: string, orderId: string): Promise<PharmacyShopOrder> {
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersDispatch, (o) => {
      if (o.fulfilment !== 'delivery') {
        throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This is a pickup order');
      }
      return this.ordersService.moveTo(o, 'dispatched', 'shop');
    });
  }

  /** Packed to ready for pickup. Pickup orders only; the patient then shows the pickup code. */
  ready(accountId: string, unitId: string, orderId: string): Promise<PharmacyShopOrder> {
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, (o) => {
      if (o.fulfilment !== 'pickup') {
        throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This is a delivery order');
      }
      return this.ordersService.moveTo(o, 'ready_for_pickup', 'shop');
    });
  }

  /**
   * Ready for pickup to picked up, against the patient's pickup code. A wrong code is counted and
   * the fifth locks the order (a locked order refuses even the right code).
   */
  async pickedUp(
    accountId: string,
    unitId: string,
    orderId: string,
    body: unknown,
  ): Promise<PharmacyShopOrder> {
    const { code } = zodCheck(PickedUpPharmacyOrderRequestSchema, body);
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, async (o) => {
      if (o.fulfilment !== 'pickup') {
        throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This is a delivery order');
      }
      if (o.status !== 'ready_for_pickup') {
        throw new AppException(
          HttpStatus.CONFLICT,
          'CONFLICT',
          `This order is ${o.status.replace(/_/g, ' ')}, not ready for pickup`,
        );
      }
      if (o.otpLockedAt || (o.otpAttempts ?? 0) >= PHARMACY_PICKUP_CODE_ATTEMPTS) {
        throw this.codeLocked();
      }
      if (!this.ordersService.verifyDeliveryOtp(o, code)) throw await this.wrongCode(o);
      return this.ordersService.moveTo(o, 'picked_up', 'shop', { where: { otpLockedAt: null } });
    });
  }

  /** Counts a wrong code atomically; the fifth locks the order. Returns the error to throw. */
  private async wrongCode(order: PharmacyOrderDocument): Promise<AppException> {
    const counted = await this.orders
      .findOneAndUpdate(
        {
          _id: order._id,
          status: 'ready_for_pickup',
          otpLockedAt: null,
          otpAttempts: { $lt: PHARMACY_PICKUP_CODE_ATTEMPTS },
        },
        { $inc: { otpAttempts: 1 } },
        { new: true },
      )
      .exec();
    if (!counted) {
      const fresh = await this.orders.findById(order._id).exec();
      return fresh?.status === 'ready_for_pickup'
        ? this.codeLocked()
        : new AppException(
            HttpStatus.CONFLICT,
            'CONFLICT',
            'This order changed. Refresh and try again.',
          );
    }
    const left = PHARMACY_PICKUP_CODE_ATTEMPTS - counted.otpAttempts;
    if (left > 0) {
      return new AppException(
        HttpStatus.BAD_REQUEST,
        'OTP_INVALID',
        'That pickup code is not right',
        {
          attemptsLeft: left,
        },
      );
    }
    await this.orders
      .findOneAndUpdate(
        { _id: order._id, otpLockedAt: null },
        { $set: { otpLockedAt: new Date() } },
      )
      .exec();
    return this.codeLocked();
  }

  private codeLocked(): AppException {
    return new AppException(
      HttpStatus.BAD_REQUEST,
      'OTP_LOCKED',
      'Too many wrong pickup codes. Cancel the order or ask Doqto support.',
      { attemptsLeft: 0 },
    );
  }

  /** Only from `accepted` (the table). The reason is shown to the patient; a paid order is refunded. */
  async cancel(
    accountId: string,
    unitId: string,
    orderId: string,
    body: unknown,
  ): Promise<PharmacyShopOrder> {
    const { reason } = zodCheck(PharmacyReasonRequestSchema, body);
    return this.move(accountId, unitId, orderId, PHARMACY_NEED.ordersWrite, (o) =>
      this.ordersService.release(o, 'cancelled', 'shop', reason),
    );
  }

  // ---- Helpers -------------------------------------------------------------------------------

  /** Scope, a fresh read of this shop's order, the move, then the hook and the answer. */
  private async move(
    accountId: string,
    unitId: string,
    orderId: string,
    need: Parameters<typeof pharmacyScope>[3],
    run: (order: PharmacyOrderDocument) => Promise<PharmacyOrderDocument>,
  ): Promise<PharmacyShopOrder> {
    const ws = await pharmacyScope(this.workspaces, accountId, unitId, need);
    const before = await this.mine(unitId, orderId);
    const after = await run(before);
    this.afterChange(before.status, after);
    return this.present(after, ws);
  }

  /**
   * PH-54 hook: tell the patient about the new status (accepted, rejected, packed, dispatched,
   * cancelled). Nothing is sent yet. Never put items, address or phone in a message.
   */
  protected afterChange(_from: PharmacyOrderStatus, _order: PharmacyOrderDocument): void {
    // Intentionally empty until notifications (PH-54).
  }

  private async mine(unitId: string, orderId: string): Promise<PharmacyOrderDocument> {
    const found = isValidObjectId(orderId)
      ? await this.orders
          .findOne({
            _id: new Types.ObjectId(orderId),
            unitId: new Types.ObjectId(unitId),
            $nor: [{ 'payment.method': 'online', 'payment.paidAt': null }],
          })
          .exec()
      : null;
    if (!found) throw AppException.notFound('Order not found');
    return found;
  }

  private async present(o: PharmacyOrderDocument, ws: Member): Promise<PharmacyShopOrder> {
    const names = await this.patientNames([o]);
    return toShopOrder(o, names.get(o._id.toHexString()) ?? 'Customer', ws);
  }

  /** The name to show: the delivery address's receiver, else the patient's own name. */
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
