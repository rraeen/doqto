import {
  LAB_PAYMENT_WINDOW_MINUTES,
  VerifyLabPaymentRequestSchema,
  type LabBooking as LabBookingDto,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import {
  DEMO_PAY,
  INTEGRATIONS_CONFIG,
  PAYMENT_PROVIDER,
  PAYMENT_WEBHOOKS,
  type DemoPay,
  type IntegrationsConfig,
  type PaymentEventHandler,
  type PaymentOrder,
  type PaymentProvider,
  type PaymentWebhookEvent,
  type PaymentWebhooks,
} from '../integrations';
import { LabLedgerService } from './lab-ledger.service';
import { LabNotificationsService } from './lab-notifications.service';
import { LabRefundService } from './lab-refund.service';
import { Lab, LabBooking, type LabBookingDocument } from './lab.schema';
import { toLabBooking } from './lab-presenters';

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

/**
 * Online payment of lab bookings (LB-35), on the same provider and webhook path as pharmacy orders
 * (PH-44). The booking waits in `payment_pending`, unseen by the lab, until the payment is captured;
 * then it becomes a `requested` booking the lab answers as usual. The signed webhook, the patient's
 * Checkout `verify` and the demo button all end in `applyCaptured`, which is idempotent on the
 * payment id. Totals are the server's: the gateway order is made for the booking total, and a
 * capture of another amount never confirms. Payment payloads and card data are never logged.
 *
 * Refunds (LB-36, `LabRefundService`): a capture that arrives after the booking ended is recorded on
 * it and given back in full at once; `refund.processed` webhooks for lab payments are applied here.
 */
@Injectable()
export class LabPaymentsService implements PaymentEventHandler, OnModuleInit {
  private readonly logger = new Logger(LabPaymentsService.name);

  constructor(
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(PAYMENT_WEBHOOKS) private readonly webhooks: PaymentWebhooks,
    @Inject(DEMO_PAY) private readonly demo: DemoPay | null,
    @Inject(INTEGRATIONS_CONFIG) private readonly integrations: IntegrationsConfig,
    private readonly alerts: LabNotificationsService,
    private readonly refunds: LabRefundService,
    /** The money ledger (LB-37). Optional so older unit tests can build the service. */
    @Optional() private readonly ledger?: LabLedgerService,
  ) {}

  onModuleInit(): void {
    // The appointment payments service is the main handler; this one gets the same verified events.
    this.webhooks.addHandler(this);
  }

  /** The Razorpay public key for Checkout; `null` in demo mode. */
  get checkoutKey(): { keyId: string | null } {
    return { keyId: this.integrations.razorpay.keyId ?? null };
  }

  /** A gateway order for a new booking. `receipt` is at most 40 characters. */
  openOrder(amountPaise: number, code: string, attempt = 1): Promise<PaymentOrder> {
    return this.provider.createOrder({
      amountPaise,
      receipt: `lab-${code}-${attempt}`,
      notes: { labBookingCode: code },
    });
  }

  // ---- The patient's routes ---------------------------------------------------------------------

  private async own(userId: string, id: string): Promise<LabBookingDocument> {
    const b = isValidObjectId(id)
      ? await this.bookings.findOne({ _id: id, patientUserId: new Types.ObjectId(userId) }).exec()
      : null;
    if (!b || !b.onlinePayment) throw AppException.notFound('Booking not found');
    return b;
  }

  async present(b: LabBookingDocument): Promise<LabBookingDto> {
    const lab = await this.labs.findById(b.labId).exec();
    if (!lab) throw AppException.notFound('Lab not found');
    return toLabBooking(b, lab, this.checkoutKey);
  }

  private async byId(id: Types.ObjectId): Promise<LabBookingDocument> {
    const b = await this.bookings.findById(id).exec();
    if (!b) throw AppException.notFound('Booking not found');
    return b;
  }

  /** Razorpay Checkout result: the signature is checked, then the booking is confirmed once. */
  async verify(userId: string, id: string, body: unknown): Promise<LabBookingDto> {
    const input = zodCheck(VerifyLabPaymentRequestSchema, body);
    const b = await this.own(userId, id);
    const p = b.onlinePayment!;
    const known =
      p.gatewayOrderId === input.razorpayOrderId ||
      (p.previousGatewayOrderIds ?? []).includes(input.razorpayOrderId);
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
    return this.present(await this.applyCaptured(b, input.razorpayPaymentId));
  }

  /** Demo mode only: the "Pay (demo)" button. It goes through the signed-webhook path. */
  async demoPay(userId: string, id: string): Promise<LabBookingDto> {
    if (!this.demo) throw AppException.notFound('Not found');
    const b = await this.own(userId, id);
    if (b.status !== 'payment_pending') return this.present(b);
    await this.demo.pay({
      orderId: b.onlinePayment!.gatewayOrderId,
      amountPaise: b.onlinePayment!.amountPaise,
    });
    return this.present(await this.byId(b._id));
  }

  /**
   * Pay again while the booking is `payment_pending` and inside the payment window. The open gateway
   * order is reused; after a failed payment a new one is made (the old id is kept, so a late capture
   * on it still finds this booking).
   */
  async retry(userId: string, id: string, now = new Date()): Promise<LabBookingDto> {
    const b = await this.own(userId, id);
    if (b.status !== 'payment_pending') throw conflict('This booking is not waiting for payment');
    const createdAt = (b as unknown as { createdAt: Date }).createdAt;
    if (now.getTime() > createdAt.getTime() + LAB_PAYMENT_WINDOW_MINUTES * 60_000) {
      throw conflict('The time to pay for this booking has passed');
    }
    const p = b.onlinePayment!;
    if (p.status !== 'failed') return this.present(b);
    const attempt = (p.previousGatewayOrderIds?.length ?? 0) + 2;
    const gateway = await this.openOrder(p.amountPaise, b.code, attempt);
    const updated = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: 'payment_pending', 'onlinePayment.status': 'failed' },
        {
          $set: {
            'onlinePayment.status': 'pending',
            'onlinePayment.gatewayOrderId': gateway.orderId,
            'onlinePayment.gateway': gateway.gateway,
          },
          $push: { 'onlinePayment.previousGatewayOrderIds': p.gatewayOrderId },
        },
        { new: true },
      )
      .exec();
    // Another retry got there first: answer with the booking as it is now.
    return this.present(updated ?? (await this.byId(b._id)));
  }

  // ---- Gateway events ---------------------------------------------------------------------------

  findByGatewayOrderId(gatewayOrderId: string): Promise<LabBookingDocument | null> {
    return this.bookings
      .findOne({
        $or: [
          { 'onlinePayment.gatewayOrderId': gatewayOrderId },
          { 'onlinePayment.previousGatewayOrderIds': gatewayOrderId },
        ],
      })
      .exec();
  }

  async handle(event: PaymentWebhookEvent): Promise<void> {
    if (event.type === 'payment.captured') {
      const b = await this.findByGatewayOrderId(event.orderId);
      if (!b) return; // Not a lab booking (an appointment's, a pharmacy order's, or unknown).
      if (b.onlinePayment!.amountPaise !== event.amountPaise) {
        // A different amount than we asked for: never confirm on it.
        return void this.logger.error(`Amount mismatch on lab booking ${b.code}`);
      }
      await this.applyCaptured(b, event.paymentId, event.at);
      return;
    }
    if (event.type === 'payment.failed') {
      // Only the open attempt can fail; the booking keeps waiting for a retry.
      await this.bookings
        .updateOne(
          {
            status: 'payment_pending',
            'onlinePayment.status': 'pending',
            'onlinePayment.gatewayOrderId': event.orderId,
          },
          { $set: { 'onlinePayment.status': 'failed' } },
        )
        .exec();
    }
    if (event.type === 'refund.processed') {
      // Ignores payments that are not a lab booking's (appointments, pharmacy orders).
      await this.refunds.refundProcessed(event.paymentId, event.refundId, event.amountPaise);
    }
  }

  /**
   * One captured payment, whichever way it arrived. Idempotent on the payment id. Moves a
   * `payment_pending` booking to `requested` once and tells the lab; for a booking that is no longer
   * waiting (it expired) the payment is recorded on it and refunded in full (LB-36).
   */
  async applyCaptured(
    b: LabBookingDocument,
    paymentId: string,
    at?: Date,
  ): Promise<LabBookingDocument> {
    if (b.onlinePayment?.paymentId === paymentId) return b; // a repeat of the same payment
    const paidAt = at ?? new Date();
    const moved = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: 'payment_pending', 'onlinePayment.paymentId': null },
        {
          $set: {
            status: 'requested',
            'onlinePayment.status': 'paid',
            'onlinePayment.paymentId': paymentId,
            'onlinePayment.paidAt': paidAt,
            // The lab's day to answer starts when the request reaches it.
            createdAt: paidAt,
          },
          $push: { statusHistory: { status: 'requested', at: paidAt } },
        },
        { new: true, timestamps: false, overwriteImmutable: true },
      )
      .exec();
    if (moved) {
      // One ledger entry for the payment (LB-37); never blocks the booking (a sweep repairs it).
      await this.ledger?.syncBooking(moved);
      await this.alerts.requestReceived(moved);
      return moved;
    }
    const fresh = await this.byId(b._id);
    if (fresh.onlinePayment?.paymentId === paymentId) return fresh; // the same payment won a race
    if (fresh.onlinePayment?.paymentId) {
      // A second, different payment on a booking that already has one: needs a person.
      this.logger.error(`Second payment on lab booking ${fresh.code}`);
      return fresh;
    }
    // Money arrived for a booking that cannot take it (it expired unpaid): keep the record.
    const recorded = await this.bookings
      .findOneAndUpdate(
        { _id: b._id, status: { $ne: 'payment_pending' }, 'onlinePayment.paymentId': null },
        {
          $set: {
            'onlinePayment.status': 'paid',
            'onlinePayment.paymentId': paymentId,
            'onlinePayment.paidAt': paidAt,
          },
        },
        { new: true },
      )
      .exec();
    if (recorded) {
      this.logger.warn(`Payment after the lab booking ${recorded.code} ended: refunding`);
      await this.ledger?.syncBooking(recorded);
      await this.refunds.refundWhole(recorded, 'late_payment');
      return this.byId(b._id);
    }
    return this.byId(b._id);
  }
}
