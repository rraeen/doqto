import {
  CodRefundPharmacyOrderRequestSchema,
  DeliverPharmacyOrderRequestSchema,
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PharmacyAdminOrderListQuerySchema,
  PharmacyAdminRevealQuerySchema,
  PharmacyReasonRequestSchema,
  type PharmacyAdminOrder,
  type PharmacyAdminOrderPage,
  type PharmacyZoneQueue,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import { AdminViewLog } from '../console-auth/admin-view-log.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { EMAIL_PROVIDER, SMS_PROVIDER, type EmailProvider, type SmsProvider } from '../integrations';
import { User } from '../users/user.schema';
import { notifyStaff } from './pharmacy-dispatch.service';
import {
  toAdminOrder,
  toAdminOrderRow,
  type AdminVisibility,
} from './pharmacy-admin-order-presenters';
import { istDate } from './pharmacy-cash.service';
import { PharmacyInvoice } from './pharmacy-invoice.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The name support sees on the delivered step (DL-02): the first word, never the whole address book. */
function firstName(name: string): string {
  return (name.trim().split(/\s+/)[0] ?? '').slice(0, 80);
}

/** Unassigned orders stay open to any delivery person. An assigned order is only theirs. */
function owns(
  order: { assigneeAccountId?: Types.ObjectId | null; deliveryStaffId?: Types.ObjectId | null },
  accountId: string,
): boolean {
  const assignee = order.assigneeAccountId ? String(order.assigneeAccountId) : '';
  const staff = order.deliveryStaffId ? String(order.deliveryStaffId) : '';
  if (!assignee && !staff) return true;
  return assignee === accountId || staff === accountId;
}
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
    @InjectModel(AdminViewLog.name) private readonly viewLogs: Model<AdminViewLog>,
    @Optional() private readonly scope?: PlatformScopeService,
    @Optional() @InjectModel(Account.name) private readonly accounts?: Model<Account>,
    @Optional() @Inject(EMAIL_PROVIDER) private readonly email?: EmailProvider,
    @Optional() @Inject(SMS_PROVIDER) private readonly sms?: SmsProvider,
  ) {}

  // ---- Reads ---------------------------------------------------------------------------------

  async list(rawQuery: unknown, viewer?: PlatformUser): Promise<PharmacyAdminOrderPage> {
    const q = zodCheck(PharmacyAdminOrderListQuerySchema, rawQuery);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyOrder> = {};
    const limited = await this.limitUnits(viewer);
    if (limited === 'none') return { items: [], nextCursor: null, total: 0 };
    if (limited) filter.unitId = { $in: limited };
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

  /**
   * One order. The phone and the street stay masked until this caller asks (`reveal`) and their
   * role may see that field. A reveal that is allowed writes one view-log row. A reveal without
   * the permission returns the mask and writes nothing.
   */
  async one(
    orderId: string,
    viewer?: PlatformUser,
    rawQuery: unknown = {},
  ): Promise<PharmacyAdminOrder> {
    const query = zodCheck(PharmacyAdminRevealQuerySchema, rawQuery ?? {});
    const order = await this.find(orderId);
    if (!(await this.orderVisible(viewer, order))) throw AppException.notFound('Order not found');
    if (!viewer) return this.present(order);
    const asked = new Set(query.reveal === undefined ? [] : [query.reveal].flat());
    const perms = new Set(viewer.permissions ?? []);
    const phone = asked.has('phone') && perms.has('pii.phone');
    const address = asked.has('address') && perms.has('pii.address');
    const at = new Date();
    if (phone) {
      await this.viewLogs.create({ accountId: viewer.id, orderId: order._id.toHexString(), field: 'phone', at });
    }
    if (address) {
      await this.viewLogs.create({
        accountId: viewer.id,
        orderId: order._id.toHexString(),
        field: 'address',
        at,
      });
    }
    return this.present(order, { phone, address });
  }

  /**
   * Dispatched orders in the caller's zones, oldest first. The row has no phone (ZN-07).
   * Waiting more than 30 minutes is overdue.
   */
  async zoneQueue(viewer?: PlatformUser, now = new Date()): Promise<PharmacyZoneQueue> {
    const filter: FilterQuery<PharmacyOrder> = { status: 'dispatched' };
    const limited = await this.limitUnits(viewer);
    if (limited === 'none') return { items: [] };
    if (limited) filter.unitId = { $in: limited };
    const rows = await this.orders.find(filter).sort({ createdAt: 1, _id: 1 }).limit(200).exec();
    return {
      items: rows.map((o) => {
        const handed =
          o.statusHistory.find((h) => h.status === 'dispatched')?.at ??
          (o as unknown as { createdAt: Date }).createdAt;
        const ageMinutes = Math.max(0, Math.floor((now.getTime() - new Date(handed).getTime()) / 60_000));
        const address = o.address as { area?: string; pincode?: string } | null;
        return {
          orderNumber: o.number,
          shopName: o.shop?.name ?? '',
          area: address?.area || o.shop?.city || '',
          pincode: address?.pincode ?? '',
          ageMinutes,
          payMode: o.payment?.method === 'cod' ? ('cash' as const) : ('online' as const),
          overdue: ageMinutes > 30,
        };
      }),
    };
  }

  // ---- Delivery ------------------------------------------------------------------------------

  /** `dispatched` to `out_for_delivery`: Doqto delivery has collected it from the shop. */
  async outForDelivery(admin: PlatformUser, orderId: string): Promise<PharmacyAdminOrder> {
    const before = await this.findFor(orderId, admin);
    if (!owns(before, admin.id)) throw AppException.notFound('Order not found');
    const after = await this.ordersService.moveTo(before, 'out_for_delivery', 'doqto_delivery', {
      set: {
        deliveryStaffId: new Types.ObjectId(admin.id),
        deliveredByName: firstName(admin.name),
      },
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
    const { otp, cashCollectedPaise, receivedBy, relation, note } = zodCheck(
      DeliverPharmacyOrderRequestSchema,
      body,
    );
    const deliveredTo = {
      ...(receivedBy ? { receivedBy } : {}),
      ...(relation ? { relation } : {}),
      ...(note ? { note } : {}),
    };
    const hasHandover = Object.keys(deliveredTo).length > 0;
    const deliveredByName = firstName(admin.name);
    const before = await this.findFor(orderId, admin);
    if (!owns(before, admin.id)) throw AppException.notFound('Order not found');
    if (before.status !== 'out_for_delivery') {
      throw conflict(`This order is ${before.status.replace(/_/g, ' ')}, not out for delivery`);
    }
    // Cash on delivery (PH-101): the staff member records exactly the amount due before delivering.
    const cod = before.cod;
    if (cod && cashCollectedPaise !== cod.amountDuePaise) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        `Collect exactly Rs ${(cod.amountDuePaise / 100).toFixed(2)} in cash before marking this order delivered`,
        {
          issues: [
            { path: 'cashCollectedPaise', message: 'The cash collected must equal the amount due' },
          ],
        },
      );
    }
    if (!cod && cashCollectedPaise !== undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'This order was paid online: there is no cash to collect',
        { issues: [{ path: 'cashCollectedPaise', message: 'Leave the cash amount out' }] },
      );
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
      set: {
        deliveredAt: at,
        deliveryStaffId: new Types.ObjectId(admin.id),
        ...(deliveredByName ? { deliveredByName } : {}),
        ...(hasHandover ? { deliveredTo } : {}),
        // The cash is recorded with who took it and when; the order is then paid.
        ...(cod
          ? {
              'cod.cashStatus': 'collected',
              'cod.cashCollectedPaise': cod.amountDuePaise,
              'cod.collectedAt': at,
              'cod.collectedBy': new Types.ObjectId(admin.id),
              'cod.collectedDay': istDate(at),
              'payment.status': 'paid',
              'payment.paidAt': at,
            }
          : {}),
      },
      // Still unlocked at the moment of the update (and the cash not recorded twice).
      where: { otpLockedAt: null, ...(cod ? { 'cod.cashStatus': 'pending' } : {}) },
    });
    // `moveTo` already brought the pharmacy ledger up to date for a delivered order (PH-60).
    await this.record(
      admin,
      'pharmacy.order_delivered',
      before,
      after,
      undefined,
      cod || hasHandover || deliveredByName
        ? {
            ...(cod ? { cashCollectedPaise: cod.amountDuePaise, collectedBy: admin.id } : {}),
            ...(deliveredByName ? { deliveredByName } : {}),
            ...(hasHandover ? { deliveredTo } : {}),
          }
        : undefined,
    );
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
    const before = await this.findFor(orderId, admin);
    if (before.status !== 'out_for_delivery' && before.status !== 'ready_for_pickup') {
      throw conflict('This order is not out for delivery or ready for pickup');
    }
    if (!before.otpLockedAt) throw conflict('This order is not locked');
    const after = await this.orders
      .findOneAndUpdate(
        { _id: before._id, status: before.status, otpLockedAt: { $ne: null } },
        { $set: { otpAttempts: 0, otpLockedAt: null } },
        { new: true },
      )
      .exec();
    if (!after) throw conflict('This order changed. Refresh and try again.');
    await this.record(admin, 'pharmacy.order_otp_unlock', before, after, reason);
    const staffId = after.deliveryStaffId ?? after.assigneeAccountId;
    if (staffId && this.accounts) {
      const account = await this.accounts.findById(staffId).exec();
      await notifyStaff(
        account,
        'pharmacy_delivery_unlocked',
        [after.number, reason],
        this.email,
        this.sms,
      );
    }
    return this.present(after);
  }

  /** Force-cancel (a failed delivery, or support): stock returns and a paid order is refunded. */
  async cancel(admin: PlatformUser, orderId: string, body: unknown): Promise<PharmacyAdminOrder> {
    const { reason } = zodCheck(PharmacyReasonRequestSchema, body);
    const before = await this.findFor(orderId, admin);
    const after = await this.ordersService.release(before, 'cancelled', 'doqto_delivery', reason);
    await this.record(admin, 'pharmacy.order_cancel', before, after, reason);
    return this.present(after);
  }

  /**
   * Manual refund of cash already collected on a COD order (PH-101): the gateway cannot refund
   * cash, so Doqto pays it back by hand and records it here. Capped at what was collected; writes a
   * ledger refund entry (the shop's share comes off its next statement); audit-logged.
   */
  async codRefund(
    admin: PlatformUser,
    orderId: string,
    body: unknown,
  ): Promise<PharmacyAdminOrder> {
    const req = zodCheck(CodRefundPharmacyOrderRequestSchema, body);
    const before = await this.findFor(orderId, admin);
    const cod = before.cod;
    if (!cod || cod.cashStatus === 'pending' || before.status !== 'delivered') {
      throw conflict('Only a delivered cash on delivery order can be refunded here');
    }
    const refunded = before.payment.refundedPaise ?? 0;
    if (req.amountPaise > cod.cashCollectedPaise - refunded) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The refund is more than the cash collected for this order',
        { issues: [{ path: 'amountPaise', message: 'More than was collected' }] },
      );
    }
    const key = `cod-${(before.payment.refunds?.length ?? 0) + 1}`;
    const full = refunded + req.amountPaise === cod.cashCollectedPaise;
    const after = await this.orders
      .findOneAndUpdate(
        { _id: before._id, status: 'delivered', 'payment.refundedPaise': refunded },
        {
          $set: { ...(full ? { 'payment.status': 'refunded' } : {}) },
          $inc: {
            'payment.refundedPaise': req.amountPaise,
            'payment.refundRequestedPaise': req.amountPaise,
          },
          $push: {
            'payment.refunds': {
              key,
              amountPaise: req.amountPaise,
              reason: req.reason,
              status: 'processed',
              refundId: req.reference,
              at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!after) throw conflict('This order changed. Refresh and try again.');
    await this.ledger.syncOrder(after);
    await this.record(admin, 'pharmacy.order_cod_refund', before, after, req.reason, {
      amountPaise: req.amountPaise,
      reference: req.reference,
    });
    return this.present(after);
  }

  // ---- Helpers -------------------------------------------------------------------------------

  /** `null` means no extra limit. `'none'` matches nothing. */
  private async limitUnits(viewer?: PlatformUser): Promise<Types.ObjectId[] | null | 'none'> {
    if (unrestricted(viewer)) return null;
    // A limited person with no scope service sees nothing: never fall back to everything.
    if (!this.scope) return 'none';
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return null;
    if (ids.length === 0) return 'none';
    return ids.filter((id) => isValidObjectId(id)).map((id) => new Types.ObjectId(id));
  }

  private async orderVisible(viewer: PlatformUser | undefined, order: PharmacyOrderDocument): Promise<boolean> {
    const limited = await this.limitUnits(viewer);
    if (limited === null) return true;
    if (limited === 'none') return false;
    return limited.some((id) => id.equals(order.unitId));
  }

  /** An order the caller may act on. Outside their zones it is the same 404 as a missing order. */
  private async findFor(orderId: string, viewer: PlatformUser): Promise<PharmacyOrderDocument> {
    const order = await this.find(orderId);
    if (!(await this.orderVisible(viewer, order))) throw AppException.notFound('Order not found');
    return order;
  }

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
    extra?: Record<string, unknown>,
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
        ...(extra ?? {}),
      },
    });
  }

  private async present(
    o: PharmacyOrderDocument,
    visibility?: AdminVisibility,
  ): Promise<PharmacyAdminOrder> {
    const [names, entries, invoice] = await Promise.all([
      this.patientNames([o]),
      this.ledger.entriesFor(o._id),
      this.invoices.findOne({ orderId: o._id }, { number: 1 }).lean().exec(),
    ]);
    return toAdminOrder(
      o,
      names.get(o._id.toHexString()) ?? 'Customer',
      { ledger: entries, invoiceNumber: invoice?.number ?? null },
      visibility,
    );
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
