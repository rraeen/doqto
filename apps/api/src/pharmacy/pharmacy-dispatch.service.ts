import {
  AssignPharmacyOrdersRequestSchema,
  ClaimPharmacyOrderRequestSchema,
  DispatchSettingsSchema,
  FailPharmacyDeliveryRequestSchema,
  PharmacyRidersQuerySchema,
  ReleasePharmacyOrderRequestSchema,
  type DispatchSettings,
  type PharmacyAssignment,
  type PharmacyAssignmentBatch,
  type PharmacyMyDay,
  type PharmacyMyDeliveries,
  type PharmacyRiderList,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account, type AccountDocument } from '../console-auth/account.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { EMAIL_PROVIDER, SMS_PROVIDER, type EmailProvider, type SmsProvider } from '../integrations';
import { Zone } from '../zones/zone.schema';
import { istDate } from './pharmacy-cash.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyPlatformConfig } from './pharmacy-platform-config.schema';
import { PharmacyShop } from './pharmacy.schema';

const SETTINGS_KEY = 'delivery_dispatch';
const DEFAULTS: DispatchSettings = { runSize: 8, claimEnabled: false };
const conflict = (message: string, reason?: string) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, reason ? { reason } : undefined);

type History = PharmacyOrder['assignmentHistory'][number];

function firstName(name: string): string {
  return (name.trim().split(/\s+/)[0] ?? '').slice(0, 80);
}

function historyOf(order: PharmacyOrderDocument): PharmacyAssignment[] {
  return (order.assignmentHistory ?? []).map((h) => ({
    action: h.action,
    accountId: h.accountId,
    name: h.name,
    at: new Date(h.at).toISOString(),
    byAccountId: h.byAccountId,
    reason: h.reason,
  }));
}

/** Email when the account has one, otherwise SMS. One of the two is enough to count as notified. */
export async function notifyStaff(
  account: { email?: string; phone?: string; language?: 'en' | 'hi' } | null,
  templateKey: string,
  params: string[],
  email?: EmailProvider,
  sms?: SmsProvider,
): Promise<boolean> {
  if (!account) return false;
  const language = account.language ?? 'en';
  if (account.email && email) {
    await email.send({ to: account.email, templateKey, language, params });
    return true;
  }
  if (account.phone && sms) {
    await sms.send({ to: account.phone, templateKey, language, params });
    return true;
  }
  return false;
}

/**
 * Who carries a dispatched order (DP-01 to DP-04). The order stays `dispatched` until the rider
 * marks it picked up. A person who no longer owns it cannot read the patient's details.
 */
@Injectable()
export class PharmacyDispatchService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(Zone.name) private readonly zones: Model<Zone>,
    @InjectModel(PharmacyPlatformConfig.name) private readonly config: Model<PharmacyPlatformConfig>,
    private readonly ordersService: PharmacyOrdersService,
    private readonly audit: AuditService,
    @Optional() @Inject(EMAIL_PROVIDER) private readonly email?: EmailProvider,
    @Optional() @Inject(SMS_PROVIDER) private readonly sms?: SmsProvider,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  async settings(): Promise<DispatchSettings> {
    const doc = await this.config.findOne({ key: SETTINGS_KEY }).exec();
    return {
      runSize: doc?.runSize && doc.runSize > 0 ? doc.runSize : DEFAULTS.runSize,
      claimEnabled: doc?.claimEnabled ?? DEFAULTS.claimEnabled,
    };
  }

  async saveSettings(admin: PlatformUser, body: unknown): Promise<DispatchSettings> {
    const next = zodCheck(DispatchSettingsSchema, body);
    const before = await this.settings();
    await this.config
      .updateOne(
        { key: SETTINGS_KEY },
        { $set: { ...next, updatedBy: admin.name || admin.id }, $setOnInsert: { key: SETTINGS_KEY } },
        { upsert: true },
      )
      .exec();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.dispatch_settings',
      entity: 'pharmacyPlatformConfig',
      entityId: new Types.ObjectId('0000000000000000000d0101'),
      before,
      after: next,
    });
    return next;
  }

  async riders(rawQuery: unknown, viewer?: PlatformUser): Promise<PharmacyRiderList> {
    const { orderNumber } = zodCheck(PharmacyRidersQuerySchema, rawQuery);
    const order = await this.byNumber(orderNumber);
    await this.assertVisible(viewer, order);
    const zoneKey = await this.zoneKey(order);
    const people = await this.eligible(order, zoneKey);
    const open = await this.openCounts(people.map((p) => p._id));
    const settings = await this.settings();
    return {
      runSize: settings.runSize,
      items: people
        .map((p) => ({
          accountId: p._id.toHexString(),
          name: p.name,
          openOrders: open.get(p._id.toHexString()) ?? 0,
        }))
        .sort((a, b) => a.openOrders - b.openOrders || a.name.localeCompare(b.name)),
    };
  }

  async assign(admin: PlatformUser, body: unknown): Promise<PharmacyAssignmentBatch> {
    const req = zodCheck(AssignPharmacyOrdersRequestSchema, body);
    const settings = await this.settings();
    if (req.orderNumbers.length > settings.runSize) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        `A run can have at most ${settings.runSize} orders`,
        { issues: [{ path: 'orderNumbers', message: `At most ${settings.runSize}` }] },
      );
    }
    const found = await this.orders.find({ number: { $in: req.orderNumbers } }).exec();
    if (found.length !== new Set(req.orderNumbers).size) {
      throw AppException.notFound('Order not found');
    }
    for (const order of found) await this.assertVisible(admin, order);
    const keys = await Promise.all(found.map((o) => this.zoneKey(o)));
    if (new Set(keys).size !== 1) throw conflict('These orders are not in the same zone', 'different_zones');
    const rider = await this.accounts.findById(req.accountId).exec();
    if (!rider || !(await this.isEligible(rider, found[0]!, keys[0]!))) {
      throw conflict('That person does not deliver in this zone');
    }
    const needsReason = found.some((o) => o.assigneeAccountId);
    if (needsReason && !req.reason) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Say why this order is moving', {
        issues: [{ path: 'reason', message: 'A reason is required' }],
      });
    }
    const at = new Date();
    const items = [];
    for (const order of found) {
      if (order.status !== 'dispatched' && order.status !== 'out_for_delivery') {
        throw conflict(`This order is ${order.status.replace(/_/g, ' ')}`);
      }
      const action = order.assigneeAccountId ? 'reassigned' : 'assigned';
      const entry: History = {
        action,
        accountId: rider._id.toHexString(),
        name: rider.name,
        at,
        byAccountId: admin.id,
        reason: req.reason ?? null,
      };
      const set: Record<string, unknown> = {
        assigneeAccountId: rider._id,
        assigneeName: rider.name,
        assignedAt: at,
      };
      if (order.status === 'out_for_delivery') {
        set.deliveryStaffId = rider._id;
        set.deliveredByName = firstName(rider.name);
      }
      const updated = await this.orders
        .findOneAndUpdate(
          { _id: order._id, status: order.status },
          { $set: set, $push: { assignmentHistory: entry } },
          { new: true },
        )
        .exec();
      if (!updated) throw conflict('This order changed. Refresh and try again.');
      items.push(this.result(updated));
    }
    await notifyStaff(rider, 'pharmacy_delivery_assigned', [req.orderNumbers.join(', ')], this.email, this.sms);
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.order_assign',
      entity: 'pharmacyOrder',
      entityId: found[0]!._id,
      before: { orderNumbers: req.orderNumbers },
      after: { accountId: rider._id.toHexString(), name: rider.name, reason: req.reason ?? null },
    });
    return { items };
  }

  async release(admin: PlatformUser, body: unknown): Promise<PharmacyAssignmentBatch> {
    const req = zodCheck(ReleasePharmacyOrderRequestSchema, body);
    const order = await this.byNumber(req.orderNumber);
    await this.assertVisible(admin, order);
    if (!order.assigneeAccountId) throw conflict('This order is not assigned');
    const updated = await this.handBack(order, admin, 'released', req.reason);
    return { items: [this.result(updated)] };
  }

  async claim(rider: PlatformUser, body: unknown): Promise<PharmacyAssignmentBatch> {
    const req = zodCheck(ClaimPharmacyOrderRequestSchema, body);
    const settings = await this.settings();
    if (!settings.claimEnabled) throw conflict('Claiming is turned off');
    const order = await this.byNumber(req.orderNumber);
    const zoneKey = await this.zoneKey(order);
    const account = await this.accounts.findById(rider.id).exec();
    if (!account || !(await this.isEligible(account, order, zoneKey))) {
      throw conflict('That order is not in your zone');
    }
    const at = new Date();
    const entry: History = {
      action: 'claimed',
      accountId: rider.id,
      name: rider.name,
      at,
      byAccountId: rider.id,
      reason: null,
    };
    const updated = await this.orders
      .findOneAndUpdate(
        { _id: order._id, status: 'dispatched', assigneeAccountId: null },
        {
          $set: { assigneeAccountId: new Types.ObjectId(rider.id), assigneeName: rider.name, assignedAt: at },
          $push: { assignmentHistory: entry },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This order was already taken', 'already_taken');
    return { items: [this.result(updated)] };
  }

  private async piiWindowMs(): Promise<number> {
    const doc = await this.config.findOne({ key: 'admin_security' }).exec();
    const hours = doc?.piiWindowHours;
    const n = typeof hours === 'number' && hours >= 1 && hours <= 72 ? hours : 2;
    return n * 60 * 60 * 1000;
  }

  async mine(rider: PlatformUser, now = new Date()): Promise<PharmacyMyDeliveries> {
    const id = new Types.ObjectId(rider.id);
    const settings = await this.settings();
    const windowMs = await this.piiWindowMs();
    const rows = await this.orders
      .find({
        status: { $in: ['dispatched', 'out_for_delivery', 'delivered'] },
        $or: [{ assigneeAccountId: id }, { deliveryStaffId: id }],
      })
      .exec();
    const mine = rows.filter((o) => {
      const assignee = String(o.assigneeAccountId ?? '') === rider.id;
      const staff = String(o.deliveryStaffId ?? '') === rider.id;
      if (o.status === 'dispatched') return assignee;
      return assignee || staff;
    });
    mine.sort((a, b) => {
      const area = this.area(a).localeCompare(this.area(b));
      if (area !== 0) return area;
      return this.pin(a).localeCompare(this.pin(b));
    });
    return {
      claimEnabled: settings.claimEnabled,
      items: mine.map((o) => {
        const expired =
          o.status === 'delivered' &&
          (!o.deliveredAt || now.getTime() - new Date(o.deliveredAt).getTime() > windowMs);
        return {
          id: o._id.toHexString(),
          number: o.number,
          shopName: o.shop?.name ?? '',
          shopPhone: o.shop?.phone ?? '',
          area: this.area(o),
          pincode: this.pin(o),
          status: o.status as 'dispatched' | 'out_for_delivery' | 'delivered',
          cashToCollectPaise: o.cod?.cashStatus === 'pending' ? o.cod.amountDuePaise : null,
          patientPhone: expired ? null : o.phone,
          addressLine: expired ? null : this.line(o),
          otpLocked: Boolean(o.otpLockedAt),
        };
      }),
    };
  }

  async myDay(rider: PlatformUser, now = new Date()): Promise<PharmacyMyDay> {
    const day = istDate(now);
    const from = new Date(`${day}T00:00:00+05:30`);
    const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
    const id = new Types.ObjectId(rider.id);
    const delivered = await this.orders
      .find({ deliveryStaffId: id, status: 'delivered', deliveredAt: { $gte: from, $lt: to } })
      .select('cod deliveredAt')
      .exec();
    const holding = await this.orders
      .find({ 'cod.collectedBy': id, 'cod.cashStatus': 'collected' })
      .select('cod')
      .exec();
    const cashCollectedPaise = delivered.reduce((n, o) => n + (o.cod?.cashCollectedPaise ?? 0), 0);
    const cashWithMePaise = holding.reduce((n, o) => n + (o.cod?.cashCollectedPaise ?? 0), 0);
    return { date: day, delivered: delivered.length, cashCollectedPaise, cashWithMePaise };
  }

  async fail(rider: PlatformUser, orderId: string, body: unknown): Promise<PharmacyAssignmentBatch> {
    const req = zodCheck(FailPharmacyDeliveryRequestSchema, body);
    const order = await this.orders.findById(orderId).exec();
    if (!order || !this.ownedBy(order, rider.id)) throw AppException.notFound('Order not found');
    if (order.status !== 'out_for_delivery') {
      throw conflict('This order is not out for delivery');
    }
    const cashBefore = order.cod?.cashStatus ?? null;
    const note = req.note ? `${req.reason}: ${req.note}` : req.reason;
    const updated = await this.handBack(order, rider, 'released', note);
    if ((updated.cod?.cashStatus ?? null) !== cashBefore) {
      throw conflict('The cash on this order changed');
    }
    await this.orders.updateOne({ _id: updated._id }, { $set: { deliveryFailReason: req.reason } }).exec();
    updated.deliveryFailReason = req.reason;
    return { items: [this.result(updated)] };
  }

  /** The assigned person, or the person who picked it up. Anyone else is not found. */
  ownedBy(order: { assigneeAccountId?: Types.ObjectId | null; deliveryStaffId?: Types.ObjectId | null }, accountId: string): boolean {
    const assignee = order.assigneeAccountId ? String(order.assigneeAccountId) : null;
    const staff = order.deliveryStaffId ? String(order.deliveryStaffId) : null;
    if (!assignee && !staff) return true;
    return assignee === accountId || staff === accountId;
  }

  private async handBack(
    order: PharmacyOrderDocument,
    actor: PlatformUser,
    action: 'released',
    reason: string,
  ): Promise<PharmacyOrderDocument> {
    const at = new Date();
    const entry: History = {
      action,
      accountId: order.assigneeAccountId ? String(order.assigneeAccountId) : null,
      name: order.assigneeName ?? '',
      at,
      byAccountId: actor.id,
      reason,
    };
    if (order.status === 'out_for_delivery') {
      const moved = await this.ordersService.moveTo(order, 'dispatched', 'doqto_delivery', {
        at,
        note: reason,
        set: {
          assigneeAccountId: null,
          assigneeName: null,
          assignedAt: null,
          deliveryStaffId: null,
          deliveredByName: null,
        },
      });
      const withHistory = await this.orders
        .findOneAndUpdate({ _id: moved._id }, { $push: { assignmentHistory: entry } }, { new: true })
        .exec();
      await this.auditRelease(actor, order, entry.accountId, reason);
      return withHistory ?? moved;
    }
    const updated = await this.orders
      .findOneAndUpdate(
        { _id: order._id, status: order.status, assigneeAccountId: order.assigneeAccountId },
        {
          $set: { assigneeAccountId: null, assigneeName: null, assignedAt: null },
          $push: { assignmentHistory: entry },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This order changed. Refresh and try again.');
    await this.auditRelease(actor, order, entry.accountId, reason);
    return updated;
  }

  private auditRelease(actor: PlatformUser, order: PharmacyOrderDocument, previous: string | null, reason: string) {
    return this.audit.record({
      actorUserId: actor.id,
      action: 'pharmacy.order_release',
      entity: 'pharmacyOrder',
      entityId: order._id,
      before: { assigneeAccountId: previous },
      after: { assigneeAccountId: null, reason },
    });
  }

  private result(order: PharmacyOrderDocument) {
    return {
      orderNumber: order.number,
      assigneeName: order.assigneeName ?? null,
      assignments: historyOf(order),
    };
  }

  /**
   * A dispatcher limited to some zones or shops only works their orders. Outside them it is the
   * same 404 as a missing order, and with no scope service a limited person sees nothing.
   */
  private async assertVisible(viewer: PlatformUser | undefined, order: PharmacyOrderDocument): Promise<void> {
    if (unrestricted(viewer)) return;
    const ids = this.scope ? await this.scope.visibleUnitIds(viewer) : [];
    if (ids !== 'all' && !ids.includes(String(order.unitId))) {
      throw AppException.notFound('Order not found');
    }
  }

  private async byNumber(number: string): Promise<PharmacyOrderDocument> {
    const order = await this.orders.findOne({ number }).exec();
    if (!order) throw AppException.notFound('Order not found');
    return order;
  }

  /** A zone id when the shop or its PIN has one, otherwise the shop itself so one shop still groups. */
  private async zoneKey(order: PharmacyOrderDocument): Promise<string> {
    const shop = await this.shops.findOne({ unitId: order.unitId }).select('zoneId pincode').exec();
    if (shop?.zoneId) return `zone:${shop.zoneId}`;
    const pin = shop?.pincode || (order.address as { pincode?: string } | null)?.pincode || '';
    if (pin) {
      const zone = await this.zones.findOne({ pincodes: pin, active: true }).select('_id').exec();
      if (zone) return `zone:${zone._id.toHexString()}`;
    }
    return `shop:${String(order.unitId)}`;
  }

  private async eligible(order: PharmacyOrderDocument, zoneKey: string) {
    const people = await this.accounts.find({ status: 'active', platformRoles: 'delivery' }).exec();
    const out = [];
    for (const person of people) {
      if (await this.isEligible(person, order, zoneKey)) out.push(person);
    }
    return out;
  }

  private async isEligible(
    account: AccountDocument,
    order: PharmacyOrderDocument,
    zoneKey: string,
  ): Promise<boolean> {
    if (!(account.platformRoles ?? []).includes('delivery') || account.status !== 'active') return false;
    const scope = account.platformScope;
    if (!scope || scope.mode === 'all') return true;
    const zoneId = zoneKey.startsWith('zone:') ? zoneKey.slice(5) : '';
    if (zoneId && (scope.zoneIds ?? []).includes(zoneId)) return true;
    return (scope.shopUnitIds ?? []).includes(String(order.unitId));
  }

  private async openCounts(ids: Types.ObjectId[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (ids.length === 0) return counts;
    const rows = await this.orders
      .find({
        status: { $in: ['dispatched', 'out_for_delivery'] },
        $or: [{ assigneeAccountId: { $in: ids } }, { deliveryStaffId: { $in: ids } }],
      })
      .select('assigneeAccountId deliveryStaffId status')
      .exec();
    for (const row of rows) {
      const key = String(row.assigneeAccountId ?? row.deliveryStaffId ?? '');
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }

  private area(order: PharmacyOrderDocument): string {
    const address = order.address as { area?: string } | null;
    return address?.area || order.shop?.city || '';
  }

  private pin(order: PharmacyOrderDocument): string {
    const address = order.address as { pincode?: string } | null;
    return address?.pincode ?? '';
  }

  private line(order: PharmacyOrderDocument): string {
    const address = order.address as { line1?: string; city?: string } | null;
    return [address?.line1, address?.city].filter(Boolean).join(', ');
  }
}
