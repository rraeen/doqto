import {
  PHARMACY_PAYMENT_WINDOW_MINUTES,
  VerifyPharmacyPaymentRequestSchema,
  type CreatePharmacyOrderResponse,
  type PharmacyOrder as PharmacyOrderDto,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import {
  DEMO_PAY,
  PAYMENT_PROVIDER,
  PAYMENT_WEBHOOKS,
  type DemoPay,
  type PaymentEventHandler,
  type PaymentProvider,
  type PaymentWebhookEvent,
  type PaymentWebhooks,
} from '../integrations';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyRefundService } from './pharmacy-refund.service';

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

/** A capture the gateway reports (a webhook, or a line of a gateway report for `reconcile`). */
export interface CapturedPayment {
  orderId: string;
  paymentId: string;
  amountPaise: number;
  at?: Date;
}

/**
 * Payment of pharmacy orders (PH-44, owner decision D4: Doqto collects everything, online only).
 * The signed webhook, the patient's Checkout `verify` and the demo button all end in
 * `applyCaptured`, which is idempotent on the payment id. A payment that arrives for an order that
 * is no longer waiting for it (expired or cancelled) is recorded and refunded at once, and never
 * reopens the order. Payment payloads and card data are never logged.
 */
@Injectable()
export class PharmacyPaymentsService implements PaymentEventHandler, OnModuleInit {
  private readonly logger = new Logger(PharmacyPaymentsService.name);

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(PAYMENT_WEBHOOKS) private readonly webhooks: PaymentWebhooks,
    @Inject(DEMO_PAY) private readonly demo: DemoPay | null,
    private readonly ordersService: PharmacyOrdersService,
    private readonly refunds: PharmacyRefundService,
  ) {}

  onModuleInit(): void {
    // The appointment payments service is the main handler; this one gets the same verified events too.
    this.webhooks.addHandler(this);
  }

  // ---- The patient's routes ---------------------------------------------------------------------

  private async own(userId: string, orderId: string): Promise<PharmacyOrderDocument> {
    const order = isValidObjectId(orderId) ? await this.orders.findById(orderId).exec() : null;
    if (!order || order.userId.toHexString() !== userId)
      throw AppException.notFound('Order not found');
    return order;
  }

  /** Razorpay Checkout result: the signature is checked, then the order is confirmed once. */
  async verify(userId: string, orderId: string, body: unknown): Promise<PharmacyOrderDto> {
    const input = zodCheck(VerifyPharmacyPaymentRequestSchema, body);
    const order = await this.own(userId, orderId);
    const known =
      order.payment.gatewayOrderId === input.razorpayOrderId ||
      (order.payment.previousGatewayOrderIds ?? []).includes(input.razorpayOrderId);
    if (!known) throw AppException.notFound('Payment not found');
    const ok = this.provider.verifyPayment({
      orderId: input.razorpayOrderId,
      paymentId: input.razorpayPaymentId,
      signature: input.razorpaySignature,
    });
    if (!ok) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The payment could not be verified',
        { issues: [{ path: 'razorpaySignature', message: 'Signature does not match' }] },
      );
    }
    const after = await this.applyCaptured(order, input.razorpayPaymentId, 'patient');
    return this.ordersService.present(after);
  }

  /** Demo mode only: the "Pay (demo)" button. It goes through the signed-webhook path. */
  async demoPay(userId: string, orderId: string): Promise<PharmacyOrderDto> {
    if (!this.demo) throw AppException.notFound('Not found');
    const order = await this.own(userId, orderId);
    if (order.status !== 'payment_pending') return this.ordersService.present(order);
    await this.demo.pay({
      orderId: order.payment.gatewayOrderId,
      amountPaise: order.payment.amountPaise,
    });
    return this.ordersService.present(await this.ordersService.byId(orderId));
  }

  /**
   * Pay again: while the order is `payment_pending` and inside the payment window. The open
   * gateway order is reused; after a failed payment a new one is made (the old id is kept, so a
   * late capture on it still finds this order).
   */
  async retry(
    userId: string,
    orderId: string,
    now: Date = new Date(),
  ): Promise<CreatePharmacyOrderResponse> {
    const order = await this.own(userId, orderId);
    if (order.status !== 'payment_pending') throw conflict('This order is not waiting for payment');
    const placedAt = (order as unknown as { createdAt: Date }).createdAt;
    if (now.getTime() > placedAt.getTime() + PHARMACY_PAYMENT_WINDOW_MINUTES * 60_000) {
      throw conflict('The time to pay for this order has passed');
    }
    if (order.payment.status !== 'failed') return this.ordersService.checkoutResponse(order);

    const attempt = (order.payment.previousGatewayOrderIds?.length ?? 0) + 2;
    const gateway = await this.provider.createOrder({
      amountPaise: order.payment.amountPaise,
      receipt: `${order.number}-${attempt}`,
      notes: { orderNumber: order.number },
    });
    const updated = await this.orders
      .findOneAndUpdate(
        { _id: order._id, status: 'payment_pending', 'payment.status': 'failed' },
        {
          $set: {
            'payment.status': 'pending',
            'payment.gatewayOrderId': gateway.orderId,
            'payment.gateway': gateway.gateway,
          },
          $push: { 'payment.previousGatewayOrderIds': order.payment.gatewayOrderId },
        },
        { new: true },
      )
      .exec();
    // Another retry got there first: answer with the order as it is now.
    return this.ordersService.checkoutResponse(updated ?? (await this.ordersService.byId(orderId)));
  }

  // ---- Gateway events ---------------------------------------------------------------------------

  async handle(event: PaymentWebhookEvent): Promise<void> {
    if (event.type === 'payment.captured') {
      const order = await this.ordersService.findByGatewayOrderId(event.orderId);
      if (!order) return; // Not a pharmacy order (an appointment's, or unknown): not ours.
      if (order.payment.amountPaise !== event.amountPaise) {
        // A different amount than we asked for: never confirm on it.
        return void this.logger.error(`Amount mismatch on order ${order.number}`);
      }
      await this.applyCaptured(order, event.paymentId, 'system', event.at);
      return;
    }
    if (event.type === 'payment.failed') {
      const order = await this.ordersService.findByGatewayOrderId(event.orderId);
      if (!order) return;
      // Only the open attempt can fail the order's payment; the order itself keeps waiting.
      await this.orders
        .updateOne(
          {
            _id: order._id,
            status: 'payment_pending',
            'payment.status': 'pending',
            'payment.gatewayOrderId': event.orderId,
          },
          { $set: { 'payment.status': 'failed' } },
        )
        .exec();
      return;
    }
    await this.refunds.refundProcessed(event.paymentId, event.refundId, event.amountPaise);
  }

  /**
   * One captured payment, whichever way it arrived. Idempotent on the payment id. Moves a
   * `payment_pending` order to `placed`; for an order that is no longer waiting (expired or
   * cancelled) it records the payment and refunds it at once, leaving the order as it is.
   */
  async applyCaptured(
    order: PharmacyOrderDocument,
    paymentId: string,
    actor: 'patient' | 'system',
    at?: Date,
  ): Promise<PharmacyOrderDocument> {
    if (order.payment.paymentId === paymentId) return order; // a repeat of the same payment
    const after = await this.ordersService.markPaid(order, { paymentId, at }, actor);
    if (after.payment.paymentId === paymentId) return after;
    return this.late(after, paymentId, at);
  }

  /** Money arrived for an order that cannot take it: keep a record, give it back. */
  private async late(
    order: PharmacyOrderDocument,
    paymentId: string,
    at?: Date,
  ): Promise<PharmacyOrderDocument> {
    if (order.payment.paymentId) {
      // A second, different payment on an order that already has one: needs a person.
      this.logger.error(`Second payment on order ${order.number}`);
      return order;
    }
    const recorded = await this.orders
      .findOneAndUpdate(
        {
          _id: order._id,
          'payment.paymentId': null,
          'payment.status': { $in: ['pending', 'failed'] },
        },
        {
          $set: {
            'payment.status': 'paid',
            'payment.paymentId': paymentId,
            'payment.paidAt': at ?? new Date(),
          },
        },
        { new: true },
      )
      .exec();
    if (!recorded) return this.ordersService.byId(order._id.toHexString());
    await this.refunds.refundWhole(recorded, 'payment received after the order ended');
    return this.ordersService.byId(order._id.toHexString());
  }

  // ---- Reconcile and jobs -----------------------------------------------------------------------

  /**
   * Fixes orders whose payment was captured at the gateway but that are still `payment_pending`
   * (a webhook that never came). Give it the captures from a gateway report; each is looked up by
   * its gateway order id and applied like a webhook. Safe to run again: applied captures change
   * nothing. Returns what it did.
   */
  async reconcile(
    captures: readonly CapturedPayment[],
  ): Promise<{ fixed: number; refunded: number; ignored: number }> {
    const out = { fixed: 0, refunded: 0, ignored: 0 };
    for (const c of captures) {
      const order = await this.ordersService.findByGatewayOrderId(c.orderId);
      if (!order || order.payment.amountPaise !== c.amountPaise) {
        out.ignored += 1;
        continue;
      }
      const wasWaiting = order.status === 'payment_pending';
      const after = await this.applyCaptured(order, c.paymentId, 'system', c.at);
      if (wasWaiting && after.status === 'placed') out.fixed += 1;
      else if (
        after.status !== 'placed' &&
        after.payment.paymentId === c.paymentId &&
        order.payment.paymentId !== c.paymentId
      )
        out.refunded += 1;
      else out.ignored += 1;
    }
    return out;
  }

  /** Job: refunds the gateway could not take earlier. */
  retryOwedRefunds(): Promise<number> {
    return this.refunds.retryOwed();
  }
}
