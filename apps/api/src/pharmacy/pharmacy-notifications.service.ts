import type { PharmacyOrderStatus } from '@doqto/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type Types } from 'mongoose';
import { Account } from '../console-auth/account.schema';
import { Membership } from '../console-auth/organization.schema';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import type { TemplateKey } from '../integrations/whatsapp/templates';
import { rupeesParam } from '../notifications/message-format';
import { NotificationsService } from '../notifications/notifications.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';

/** The daily stock summary email to the shop (PH-65): two counts, no medicine names. */
export const PHARMACY_STOCK_ALERTS_EMAIL = 'pharmacy_stock_alerts';

/** The email the shop gets for a new paid order. Its wording is the email provider's (ADR 0011). */
export const PHARMACY_NEW_ORDER_EMAIL = 'pharmacy_new_order';

const itemCount = (o: PharmacyOrderDocument): number =>
  o.items.filter((i) => !i.removed).reduce((n, i) => n + i.qty, 0);

/**
 * Messages about pharmacy orders (PH-54). The patient's go through the existing outbox with
 * approved templates (so the Demo inbox shows them); the shop's is an email to the owner and to
 * staff who hold the `orders` permission. What goes into a message is only the order number, the
 * shop's name, an amount in rupees or an item count: never a medicine name, an address, a phone
 * number or the delivery code (the app shows the code). Each message has a key made of order and
 * event, so a replayed webhook or a retried job sends nothing twice. Every method swallows its own
 * failures and logs the order number only, so a message can never break an order.
 */
@Injectable()
export class PharmacyNotificationsService {
  private readonly logger = new Logger(PharmacyNotificationsService.name);

  constructor(
    private readonly outbox: NotificationsService,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  /** After any status change: `from` is the status before, `order` the order as it is now. */
  async onOrderChange(from: PharmacyOrderStatus, order: PharmacyOrderDocument): Promise<void> {
    await this.safely(order, async () => {
      switch (order.status) {
        case 'placed':
          if (from === 'payment_pending') await this.tellShop(order);
          // Cash on delivery (PH-101): tell the patient what to pay at the door (number and amount only).
          if (from === 'payment_pending' && order.payment.method === 'cod') {
            await this.toPatient(order, 'placed-cod', 'pharmacy_order_placed_cod', [
              order.number,
              rupeesParam(order.bill.totalPaise),
            ]);
          }
          return;
        case 'accepted':
          return this.toPatient(order, 'accepted', 'pharmacy_order_accepted', [
            order.number,
            order.shop.name,
          ]);
        case 'rejected':
          return this.toPatient(order, 'rejected', 'pharmacy_order_rejected', [
            order.number,
            order.shop.name,
            rupeesParam(order.payment.amountPaise),
          ]);
        case 'packed':
          // "Waiting for Doqto delivery" is wrong for a pickup order: it gets the ready message.
          if (order.fulfilment === 'pickup') return;
          return this.toPatient(order, 'packed', 'pharmacy_order_packed', [
            order.number,
            order.shop.name,
          ]);
        case 'ready_for_pickup':
          // The pickup code is in the app, never in the message.
          return this.toPatient(order, 'ready-for-pickup', 'pharmacy_order_ready_for_pickup', [
            order.number,
            order.shop.name,
          ]);
        case 'out_for_delivery':
          // The delivery code is in the app, never in the message.
          return this.toPatient(order, 'out_for_delivery', 'pharmacy_order_out_for_delivery', [
            order.number,
          ]);
        case 'delivered':
          return this.toPatient(order, 'delivered', 'pharmacy_order_delivered', [
            order.number,
            order.shop.name,
          ]);
        case 'cancelled':
          // A cancel that unwinds an unanswered partial fill says so; other cancels are told by the refund.
          if (order.partialFill?.status === 'expired' && order.payment.paymentId) {
            return this.toPatient(order, 'partial-timeout', 'pharmacy_partial_fill_timed_out', [
              order.number,
              rupeesParam(order.payment.amountPaise),
            ]);
          }
          return;
        default:
          return;
      }
    });
  }

  /** The shop marked items unavailable and the patient has to answer. One message per round. */
  async onItemsUnavailable(order: PharmacyOrderDocument): Promise<void> {
    const changeId = order.partialFill?.changeId;
    if (!changeId) return;
    await this.safely(order, () =>
      this.toPatient(order, `unavailable:${changeId}`, 'pharmacy_items_unavailable', [
        order.number,
        order.shop.name,
      ]),
    );
  }

  /**
   * A refund was made (`key` names it). The rejected and unanswered-partial-fill orders have their
   * own message that already carries the amount, so they get no second one.
   */
  async onRefund(order: PharmacyOrderDocument, key: string, amountPaise: number): Promise<void> {
    if (order.status === 'rejected' || order.partialFill?.status === 'expired') return;
    await this.safely(order, () =>
      this.toPatient(order, `refund:${key}`, 'pharmacy_order_refunded', [
        order.number,
        rupeesParam(amountPaise),
      ]),
    );
  }

  /** Doqto support closed a problem report. */
  async onDisputeResolved(order: PharmacyOrderDocument, disputeId: string): Promise<void> {
    await this.safely(order, () =>
      this.toPatient(order, `dispute:${disputeId}`, 'pharmacy_dispute_resolved', [order.number]),
    );
  }

  // ---- Helpers -----------------------------------------------------------------------------------

  private async safely(order: PharmacyOrderDocument, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch {
      this.logger.warn(`Could not send a message for order ${order.number}`);
    }
  }

  private async toPatient(
    order: PharmacyOrderDocument,
    event: string,
    template: TemplateKey,
    params: readonly string[],
  ): Promise<void> {
    await this.outbox.notify({
      userId: order.userId,
      template,
      params: () => params,
      dedupeKey: `pharmacy:${order._id.toHexString()}:${event}`,
    });
  }

  /**
   * The daily stock summary (PH-65): one email each to the owner and to staff with the `products`
   * permission. Parameters are only the two counts. The caller makes sure it runs once a day.
   */
  async onStockAlerts(unitId: Types.ObjectId, lowStock: number, expiring: number): Promise<void> {
    try {
      const members = await this.memberships.find({ unitId }).exec();
      const wanted = members.filter(
        (m) => m.role === 'owner' || m.permissions.includes('products'),
      );
      if (wanted.length === 0) return;
      const people = await this.accounts
        .find({ _id: { $in: wanted.map((m) => m.accountId) } }, { email: 1 })
        .exec();
      for (const person of people) {
        if (!person.email) continue;
        try {
          await this.email.send({
            to: person.email,
            templateKey: PHARMACY_STOCK_ALERTS_EMAIL,
            language: 'en',
            params: [String(lowStock), String(expiring)],
          });
        } catch {
          this.logger.warn('Could not email a stock alert');
        }
      }
    } catch {
      this.logger.warn('Could not send the stock alert emails');
    }
  }

  /** New paid order: one email each to the owner and to staff with the `orders` permission, once. */
  private async tellShop(order: PharmacyOrderDocument): Promise<void> {
    const first = await this.orders
      .findOneAndUpdate(
        { _id: order._id, shopNotifiedAt: null },
        { $set: { shopNotifiedAt: new Date() } },
        { new: false },
      )
      .exec();
    if (!first) return;
    const members = await this.memberships.find({ unitId: order.unitId }).exec();
    const wanted = members.filter((m) => m.role === 'owner' || m.permissions.includes('orders'));
    if (wanted.length === 0) return;
    const people = await this.accounts
      .find({ _id: { $in: wanted.map((m) => m.accountId) } }, { email: 1 })
      .exec();
    const count = String(itemCount(order));
    for (const person of people) {
      if (!person.email) continue;
      try {
        await this.email.send({
          to: person.email,
          templateKey: PHARMACY_NEW_ORDER_EMAIL,
          language: 'en',
          params: [order.number, count],
        });
      } catch {
        this.logger.warn(`Could not email the shop about order ${order.number}`);
      }
    }
  }
}
