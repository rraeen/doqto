import {
  MarkPharmacyItemUnavailableRequestSchema,
  PHARMACY_PARTIAL_FILL_WINDOW_MINUTES,
  computePharmacyBill,
  type PharmacyBill,
  type PharmacyOrder as PharmacyOrderDto,
  type PharmacyShopOrder,
} from '@doqto/shared';
import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { toShopOrder } from './pharmacy-order-presenters';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';
import { PharmacyStockService } from './pharmacy-stock.service';
import { PharmacyShop, type PharmacyShopDocument } from './pharmacy.schema';

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

type DeliveryRules = { feePaise: number; freeAbovePaise: number | null };

/**
 * The bill after some lines are taken off (PH-51). Built with the shared bill rules over the lines
 * that stay (GST is inside each line, as at checkout). Two rules favour the patient, because the
 * shop started the change: the shop's minimum order is not checked again, and the delivery fee can
 * go down (free delivery may now apply) but never up. The refund is the old total minus this one.
 */
export function recalculateBill(
  old: PharmacyBill,
  keep: readonly { mrpPaise: number; pricePaise: number; gstPercent: number; qty: number }[],
  rules: DeliveryRules,
  fulfilment: 'delivery' | 'pickup',
): PharmacyBill {
  const fresh = computePharmacyBill(
    keep.map((l) => ({
      mrpPaise: l.mrpPaise,
      pricePaise: l.pricePaise,
      gstPercent: l.gstPercent,
      qty: l.qty,
      issue: null,
    })),
    {
      deliveryFeePaise: rules.feePaise,
      freeDeliveryAbovePaise: rules.freeAbovePaise,
      minOrderPaise: 0,
    },
    fulfilment,
  );
  const fee = Math.min(old.deliveryFeePaise, fresh.deliveryFeePaise);
  const free =
    fee === 0 &&
    fulfilment === 'delivery' &&
    (old.freeDeliveryApplied || fresh.freeDeliveryApplied);
  return {
    ...fresh,
    deliveryFeePaise: fee,
    totalPaise: fresh.itemsPaise + fee,
    freeDeliveryApplied: free,
    amountToFreeDeliveryPaise: free ? null : fresh.amountToFreeDeliveryPaise,
    minOrderPaise: 0,
    amountToMinimumPaise: 0,
  };
}

/**
 * Partial fill (PH-51): while an order is `accepted` the shop marks items unavailable and the
 * patient accepts the smaller order, or cancels it. Nothing packs while the patient is deciding.
 * Each decision is one conditional update on the round's `changeId`, so it happens once; the stock
 * of removed lines goes back once and the refund is keyed `partial-<changeId>`, so repeats pay
 * nothing twice and the total refunded can never pass what was paid. Never logs items or contact data.
 */
@Injectable()
export class PharmacyPartialFillService {
  private readonly logger = new Logger(PharmacyPartialFillService.name);

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly ordersService: PharmacyOrdersService,
    private readonly stock: PharmacyStockService,
    private readonly refunds: PharmacyRefundService,
    private readonly ledger: PharmacyLedgerService,
    private readonly workspaces: WorkspacesService,
    @Optional() private readonly notifications?: PharmacyNotificationsService,
  ) {}

  // ---- The shop marks an item unavailable --------------------------------------------------------

  async markUnavailable(
    accountId: string,
    unitId: string,
    orderId: string,
    body: unknown,
    now: Date = new Date(),
  ): Promise<PharmacyShopOrder> {
    const ws = await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.ordersWrite);
    const input = zodCheck(MarkPharmacyItemUnavailableRequestSchema, body);
    const order = await this.shopOrder(unitId, orderId);
    if (order.status !== 'accepted')
      throw conflict('Items can be marked unavailable only while the order is accepted');

    const item = order.items.find(
      (i) => !i.removed && i.productId.toHexString() === input.productId,
    );
    if (!item) throw AppException.notFound('That product is not on this order');
    const live = order.items.filter((i) => !i.removed);
    const pf = order.partialFill;
    const marked = pf?.status === 'awaiting_patient' ? pf.lines.length : 0;
    if (
      pf?.status === 'awaiting_patient' &&
      pf.lines.some((l) => l.productId.equals(item.productId))
    ) {
      throw conflict('That item is already marked unavailable');
    }
    if (marked + 1 >= live.length) {
      throw conflict('That would remove every item. Reject or cancel the order instead.');
    }
    const line = {
      productId: item.productId,
      name: item.name,
      qty: item.qty,
      linePaise: item.linePaise,
    };

    const updated =
      pf?.status === 'awaiting_patient'
        ? // Another item in the same round: the patient's clock starts again.
          await this.orders
            .findOneAndUpdate(
              {
                _id: order._id,
                status: 'accepted',
                'partialFill.status': 'awaiting_patient',
                'partialFill.changeId': pf.changeId,
                'partialFill.lines.productId': { $ne: item.productId },
              },
              {
                $push: { 'partialFill.lines': line },
                $set: {
                  'partialFill.requestedAt': now,
                  ...(input.reason ? { 'partialFill.reason': input.reason } : {}),
                },
              },
              { new: true },
            )
            .exec()
        : await this.orders
            .findOneAndUpdate(
              {
                _id: order._id,
                status: 'accepted',
                $or: [{ partialFill: null }, { 'partialFill.status': 'accepted' }],
              },
              {
                $set: {
                  partialFill: {
                    changeId: new Types.ObjectId().toHexString(),
                    status: 'awaiting_patient',
                    reason: input.reason ?? null,
                    lines: [line],
                    requestedAt: now,
                    decidedAt: null,
                    refundPaise: 0,
                    newTotalPaise: null,
                  },
                },
              },
              { new: true },
            )
            .exec();
    if (!updated) throw conflict('This order changed. Refresh and try again.');
    // One message per round, even if more items are added to it (PH-54).
    await this.notifications?.onItemsUnavailable(updated);
    return toShopOrder(
      updated,
      (updated.address as { name?: string } | null)?.name ?? 'Customer',
      ws,
    );
  }

  // ---- The patient answers -----------------------------------------------------------------------

  async accept(userId: string, orderId: string, now: Date = new Date()): Promise<PharmacyOrderDto> {
    const order = await this.waiting(userId, orderId);
    const pf = order.partialFill!;
    const removedIds = pf.lines.map((l) => l.productId);
    const keep = order.items.filter(
      (i) => !i.removed && !removedIds.some((id) => id.equals(i.productId)),
    );
    if (keep.length === 0)
      throw conflict('Nothing would be left of this order. Cancel it instead.');
    const shop = await this.shops.findOne({ unitId: order.unitId }).exec();
    const bill = recalculateBill(order.bill, keep, this.rulesOf(shop, order), order.fulfilment);
    const refundPaise = order.bill.totalPaise - bill.totalPaise;
    if (refundPaise <= 0) throw conflict('The new total is not lower than the old one');

    const moved = await this.orders
      .findOneAndUpdate(
        {
          _id: order._id,
          status: 'accepted',
          'partialFill.status': 'awaiting_patient',
          'partialFill.changeId': pf.changeId,
        },
        {
          $set: {
            'partialFill.status': 'accepted',
            'partialFill.decidedAt': now,
            'partialFill.refundPaise': refundPaise,
            'partialFill.newTotalPaise': bill.totalPaise,
            // A cash on delivery order's amount due follows the new total (PH-101).
            ...(order.cod ? { 'cod.amountDuePaise': bill.totalPaise } : {}),
            bill,
            'items.$[r].removed': true,
          },
        },
        { new: true, arrayFilters: [{ 'r.productId': { $in: removedIds } }] },
      )
      .exec();
    if (!moved) throw conflict('This order changed. Refresh and try again.');

    // Once, because only the update above can win: the removed lines' stock returns.
    for (const l of pf.lines) {
      try {
        await this.stock.adjustStock({
          unitId: moved.unitId.toHexString(),
          productId: l.productId.toHexString(),
          delta: l.qty,
          reason: 'order_cancelled',
          orderId: moved._id.toHexString(),
          note: moved.number,
        });
      } catch {
        this.logger.error(
          `Could not give stock back for order ${moved.number}, product ${l.productId.toHexString()}`,
        );
      }
    }
    if (moved.payment.paymentId) {
      try {
        await this.refunds.refund(moved, {
          amountPaise: refundPaise,
          key: `partial-${pf.changeId}`,
          reason: 'items unavailable',
        });
      } catch {
        this.logger.error(`Partial refund for order ${moved.number} could not be started`);
      }
    }
    await this.ledger.syncOrder(moved);
    return this.ordersService.present(await this.ordersService.byId(moved._id.toHexString()));
  }

  /** The patient cancels the whole order instead: stock returns and everything paid is refunded. */
  async decline(
    userId: string,
    orderId: string,
    now: Date = new Date(),
  ): Promise<PharmacyOrderDto> {
    const order = await this.waiting(userId, orderId);
    const done = await this.ordersService.release(
      order,
      'cancelled',
      'patient',
      'Declined the order without the unavailable items',
      { 'partialFill.status': 'declined', 'partialFill.decidedAt': now },
      {
        'partialFill.status': 'awaiting_patient',
        'partialFill.changeId': order.partialFill!.changeId,
      },
    );
    return this.ordersService.present(done);
  }

  /**
   * Job: a round the patient did not answer in time cancels the whole order with a full refund.
   * The history names the patient as the actor because the status table gives `system` no move out
   * of `accepted`; the note says why. Returns how many orders it cancelled.
   */
  async expireStale(now: Date = new Date(), limit = 50): Promise<number> {
    const cutoff = new Date(now.getTime() - PHARMACY_PARTIAL_FILL_WINDOW_MINUTES * 60_000);
    const stale = await this.orders
      .find({
        status: 'accepted',
        'partialFill.status': 'awaiting_patient',
        'partialFill.requestedAt': { $lte: cutoff },
      })
      .limit(limit)
      .exec();
    let done = 0;
    for (const order of stale) {
      try {
        await this.ordersService.release(
          order,
          'cancelled',
          'patient',
          'No answer about the unavailable items in time',
          { 'partialFill.status': 'expired', 'partialFill.decidedAt': now },
          {
            'partialFill.status': 'awaiting_patient',
            'partialFill.changeId': order.partialFill!.changeId,
          },
        );
        done += 1;
      } catch (e) {
        // The patient answered in the meantime: that decision stands.
        if (!(e instanceof AppException))
          this.logger.error(`Could not expire a partial fill on order ${order.number}`);
      }
    }
    return done;
  }

  // ---- Helpers -----------------------------------------------------------------------------------

  private rulesOf(shop: PharmacyShopDocument | null, order: PharmacyOrderDocument): DeliveryRules {
    return {
      feePaise: shop?.delivery.feePaise ?? order.bill.deliveryFeePaise,
      freeAbovePaise: shop?.delivery.freeAbovePaise ?? null,
    };
  }

  /** The patient's own `accepted` order that is waiting for their answer. */
  private async waiting(userId: string, orderId: string): Promise<PharmacyOrderDocument> {
    const order = isValidObjectId(orderId)
      ? await this.orders
          .findOne({ _id: new Types.ObjectId(orderId), userId: new Types.ObjectId(userId) })
          .exec()
      : null;
    if (!order) throw AppException.notFound('Order not found');
    if (order.status !== 'accepted' || order.partialFill?.status !== 'awaiting_patient') {
      throw conflict('Nothing is waiting for your answer on this order');
    }
    return order;
  }

  private async shopOrder(unitId: string, orderId: string): Promise<PharmacyOrderDocument> {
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
}
