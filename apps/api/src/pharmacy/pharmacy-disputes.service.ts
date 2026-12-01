import {
  PHARMACY_PROBLEM_WINDOW_HOURS,
  PharmacyDisputeListQuerySchema,
  ReportPharmacyProblemRequestSchema,
  ResolvePharmacyDisputeRequestSchema,
  type PharmacyDispute as PharmacyDisputeDto,
  type PharmacyDisputePage,
  type PharmacyOrder as PharmacyOrderDto,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { PharmacyDispute, type PharmacyDisputeDocument } from './pharmacy-dispute.schema';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyRefundService } from './pharmacy-refund.service';

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
type Stamped = { createdAt: Date };

export function toDisputeDto(d: PharmacyDisputeDocument): PharmacyDisputeDto {
  return {
    id: d._id.toHexString(),
    orderId: d.orderId.toHexString(),
    orderNumber: d.orderNumber,
    shopName: d.shopName,
    kind: d.kind,
    status: d.status,
    openedAt: (d as unknown as Stamped).createdAt.toISOString(),
    resolutionNote: d.resolutionNote ?? null,
    refundedPaise: d.refundedPaise,
    resolvedAt: d.resolvedAt ? d.resolvedAt.toISOString() : null,
  };
}

/** When the order was delivered: the stored time, else the history entry. */
function deliveredAt(o: PharmacyOrderDocument): Date | null {
  if (o.deliveredAt) return o.deliveredAt;
  return [...o.statusHistory].reverse().find((h) => h.status === 'delivered' || h.status === 'picked_up')
    ?.at ?? null;
}

/**
 * Problems reported on delivered orders (PH-51). The patient names one fixed reason within
 * `PHARMACY_PROBLEM_WINDOW_HOURS` of delivery; it opens one dispute per order and reason. The record
 * keeps ids and the reason only (the patient's text is not stored on it). Doqto support (admin role)
 * closes it, with a refund if it decides one; every admin action is audit-logged.
 */
@Injectable()
export class PharmacyDisputesService {
  constructor(
    @InjectModel(PharmacyDispute.name) private readonly disputes: Model<PharmacyDispute>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    private readonly ordersService: PharmacyOrdersService,
    private readonly refunds: PharmacyRefundService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: PharmacyNotificationsService,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  // ---- The patient reports -----------------------------------------------------------------------

  async report(
    userId: string,
    orderId: string,
    body: unknown,
    now: Date = new Date(),
  ): Promise<PharmacyOrderDto> {
    const input = zodCheck(ReportPharmacyProblemRequestSchema, body);
    const order = isValidObjectId(orderId)
      ? await this.orders
          .findOne({ _id: new Types.ObjectId(orderId), userId: new Types.ObjectId(userId) })
          .exec()
      : null;
    if (!order) throw AppException.notFound('Order not found');
    if (order.status !== 'delivered' && order.status !== 'picked_up')
      throw conflict('A problem can be reported once the order is delivered');
    const at = deliveredAt(order);
    if (!at || now.getTime() > at.getTime() + PHARMACY_PROBLEM_WINDOW_HOURS * 3_600_000) {
      throw conflict(
        `A problem must be reported within ${PHARMACY_PROBLEM_WINDOW_HOURS} hours of delivery`,
      );
    }
    let dispute: PharmacyDisputeDocument;
    try {
      dispute = await this.disputes.create({
        orderId: order._id,
        orderNumber: order.number,
        unitId: order.unitId,
        shopName: order.shop.name,
        userId: order.userId,
        kind: input.kind,
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('You already reported this problem on this order');
      }
      throw e;
    }
    await this.orders
      .updateOne(
        { _id: order._id },
        {
          $set: { dispute: { id: dispute._id, kind: dispute.kind, status: 'open', openedAt: now } },
        },
      )
      .exec();
    return this.ordersService.present(await this.ordersService.byId(order._id.toHexString()));
  }

  // ---- Doqto support -----------------------------------------------------------------------------

  async list(rawQuery: unknown, viewer?: PlatformUser): Promise<PharmacyDisputePage> {
    const q = zodCheck(PharmacyDisputeListQuerySchema, rawQuery);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyDispute> = q.status ? { status: q.status } : {};
    // A person limited to some zones or shops sees only the disputes on those shops' orders.
    const limited = await this.limitUnits(viewer);
    if (limited === 'none') return { items: [], nextCursor: null, total: 0 };
    if (limited) filter.unitId = { $in: limited };
    const [rows, total] = await Promise.all([
      this.disputes
        .find(filter)
        // Open cases are worked oldest first; closed ones newest first.
        .sort(q.status === 'open' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.disputes.countDocuments(filter).exec(),
    ]);
    return {
      items: rows.slice(0, q.limit).map(toDisputeDto),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async one(id: string, viewer?: PlatformUser): Promise<PharmacyDisputeDto> {
    return toDisputeDto(await this.findFor(id, viewer));
  }

  /**
   * Closes an open dispute, once. `refunded` refunds through the order's refund service with key
   * `dispute-<id>` (so a repeat pays nothing twice and the total stays within what was paid); if the
   * refund is refused the dispute stays open.
   */
  async resolve(
    admin: PlatformUser,
    id: string,
    body: unknown,
    now: Date = new Date(),
  ): Promise<PharmacyDisputeDto> {
    const input = zodCheck(ResolvePharmacyDisputeRequestSchema, body);
    const before = await this.findFor(id, admin);
    if (before.status !== 'open') throw conflict('This dispute is already closed');
    const claimed = await this.disputes
      .findOneAndUpdate(
        { _id: before._id, status: 'open' },
        {
          $set: {
            status: input.outcome,
            resolutionNote: input.note,
            resolvedAt: now,
            resolvedBy: new Types.ObjectId(admin.id),
            refundedPaise: input.refundPaise ?? 0,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) throw conflict('This dispute changed. Refresh and try again.');

    if (input.outcome === 'refunded' && input.refundPaise !== undefined) {
      try {
        await this.refunds.refund(
          { _id: claimed.orderId },
          { amountPaise: input.refundPaise, key: `dispute-${id}`, reason: 'dispute' },
        );
      } catch (e) {
        // The refund was refused (more than is left, nothing captured): reopen it for a new decision.
        await this.disputes
          .updateOne(
            { _id: claimed._id, status: 'refunded' },
            {
              $set: {
                status: 'open',
                resolutionNote: null,
                resolvedAt: null,
                resolvedBy: null,
                refundedPaise: 0,
              },
            },
          )
          .exec();
        throw e;
      }
    }
    await this.orders
      .updateOne(
        { _id: claimed.orderId, 'dispute.id': claimed._id },
        { $set: { 'dispute.status': claimed.status } },
      )
      .exec();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.dispute_resolve',
      entity: 'pharmacyDispute',
      entityId: claimed._id,
      before: { status: 'open' },
      after: {
        status: claimed.status,
        orderNumber: claimed.orderNumber,
        kind: claimed.kind,
        refundedPaise: claimed.refundedPaise,
        note: input.note,
      },
    });
    const order = await this.orders.findById(claimed.orderId).exec();
    if (order) await this.notifications?.onDisputeResolved(order, id);
    return toDisputeDto(claimed);
  }

  /** `null` means no limit; `'none'` matches nothing. A limited person is never widened to everyone. */
  private async limitUnits(viewer?: PlatformUser): Promise<Types.ObjectId[] | null | 'none'> {
    if (unrestricted(viewer)) return null;
    if (!this.scope) return 'none';
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return null;
    const valid = ids.filter((id) => isValidObjectId(id)).map((id) => new Types.ObjectId(id));
    return valid.length === 0 ? 'none' : valid;
  }

  /** A dispute the caller may act on. Outside their shops it is the same 404 as a missing one. */
  private async findFor(id: string, viewer?: PlatformUser): Promise<PharmacyDisputeDocument> {
    const found = await this.find(id);
    const limited = await this.limitUnits(viewer);
    if (limited === 'none' || (limited && !limited.some((u) => u.equals(found.unitId)))) {
      throw AppException.notFound('Dispute not found');
    }
    return found;
  }

  private async find(id: string): Promise<PharmacyDisputeDocument> {
    const found = isValidObjectId(id) ? await this.disputes.findById(id).exec() : null;
    if (!found) throw AppException.notFound('Dispute not found');
    return found;
  }
}
