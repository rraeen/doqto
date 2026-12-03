import {
  CancelPharmacyOrderRequestSchema,
  CreatePharmacyOrderRequestSchema,
  IDEMPOTENCY_KEY_REGEX,
  PHARMACY_ORDER_STATUSES,
  PharmacyOrderListQuerySchema,
  isTerminalPharmacyStatus,
  PHARMACY_DELIVERY_OTP_LENGTH,
  PHARMACY_PARTIAL_FILL_WINDOW_MINUTES,
  PHARMACY_PICKUP_WINDOW_HOURS,
  canTransition,
  computePharmacyBill,
  PHARMACY_COD_MAX_PAISE,
  isPharmacyPaymentMethodEnabled,
  pharmacyGstIncludedPaise,
  type CreatePharmacyOrderResponse,
  type PharmacyNotServiceableDetails,
  type PharmacyOrder as PharmacyOrderDto,
  type PharmacyOrderActor,
  type PharmacyOrderPage,
  type PharmacyOrderStatus,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { AppConfig } from '../config/app-config.service';
import {
  INTEGRATIONS_CONFIG,
  PAYMENT_PROVIDER,
  hashSecret,
  randomNumericCode,
  safeEqualHex,
  type IntegrationsConfig,
  type PaymentProvider,
} from '../integrations';
import { ParamSealer } from '../notifications/seal';
import { PlatformSettingsReader } from '../settings/platform-settings.reader';
import { PharmacyAddressesService } from './pharmacy-addresses.service';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';
import { PharmacyCart } from './pharmacy-cart.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { haversineKm, toShopCard } from './pharmacy-public.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { PharmacyStockService } from './pharmacy-stock.service';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  type PharmacyProductDocument,
  type PharmacyShopDocument,
} from './pharmacy.schema';

const NUMBER_ATTEMPTS = 8;

const conflict = (message: string, details?: Record<string, unknown>) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details);

const coded = (
  code: 'OUT_OF_STOCK' | 'PRICE_CHANGED' | 'NOT_SERVICEABLE' | 'BELOW_MINIMUM' | 'SHOP_CLOSED',
  message: string,
  details?: Record<string, unknown>,
) => new AppException(HttpStatus.CONFLICT, code, message, details);

const validation = (
  issues: { path: string; message: string }[],
  message = 'Some fields are invalid',
) => new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message, { issues });

/** `YYYYMMDD` of the IST day. */
function istDay(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10).replace(/-/g, '');
}

function newOrderNumber(now: Date): string {
  return `PH-${istDay(now)}-${String(1000 + Math.floor(Math.random() * 9000))}`;
}

/** A line of the cart that passed every check, as the order will keep it. */
interface Line {
  product: PharmacyProductDocument;
  qty: number;
}

type Stamped = { createdAt: Date; updatedAt: Date };

/** A line the shop marked unavailable that the patient has not answered yet. */
function awaitingLine(o: PharmacyOrderDocument, productId: Types.ObjectId): boolean {
  const pf = o.partialFill;
  return pf?.status === 'awaiting_patient' && pf.lines.some((l) => l.productId.equals(productId));
}

/** The cash side of a cash on delivery order; `null` for an online order. No staff ids. */
export function toCodDto(o: PharmacyOrderDocument): PharmacyOrderDto['cod'] {
  const c = o.cod;
  if (!c) return null;
  return {
    amountDuePaise: c.amountDuePaise,
    cashStatus: c.cashStatus,
    cashCollectedPaise: c.cashCollectedPaise,
    collectedAt: c.collectedAt ? c.collectedAt.toISOString() : null,
    depositedAt: c.depositedAt ? c.depositedAt.toISOString() : null,
  };
}

/** The latest unavailable-items round, with when the patient must answer by while it waits. */
export function toPartialFillDto(o: PharmacyOrderDocument): PharmacyOrderDto['partialFill'] {
  const pf = o.partialFill;
  if (!pf) return null;
  return {
    changeId: pf.changeId,
    status: pf.status,
    reason: pf.reason ?? null,
    lines: pf.lines.map((l) => ({
      productId: l.productId.toHexString(),
      name: l.name,
      qty: l.qty,
      linePaise: l.linePaise,
    })),
    requestedAt: pf.requestedAt.toISOString(),
    respondBy:
      pf.status === 'awaiting_patient'
        ? new Date(
            pf.requestedAt.getTime() + PHARMACY_PARTIAL_FILL_WINDOW_MINUTES * 60_000,
          ).toISOString()
        : null,
    decidedAt: pf.decidedAt ? pf.decidedAt.toISOString() : null,
    refundPaise: pf.refundPaise,
    newTotalPaise: pf.newTotalPaise ?? null,
  };
}

/** When a ready pickup order is cancelled if nobody collects it; `null` in every other status. */
export function pickupBy(o: PharmacyOrderDocument): string | null {
  if (o.status !== 'ready_for_pickup') return null;
  const ready = [...o.statusHistory].reverse().find((h) => h.status === 'ready_for_pickup');
  if (!ready) return null;
  return new Date(ready.at.getTime() + PHARMACY_PICKUP_WINDOW_HOURS * 3_600_000).toISOString();
}

/**
 * What the patient may see of a handover (DL-03): the name, and the relation only when it is
 * neighbour or security. The note never leaves this function.
 */
export function patientHandover(
  deliveredTo: { receivedBy?: string; relation?: string; note?: string } | null | undefined,
): { receivedBy: string | null; receivedByRelation: 'neighbour' | 'security' | null } {
  const receivedBy = deliveredTo?.receivedBy?.trim() || null;
  const relation = deliveredTo?.relation;
  const receivedByRelation =
    receivedBy && (relation === 'neighbour' || relation === 'security') ? relation : null;
  return { receivedBy, receivedByRelation };
}

/** The order as the signed-in patient sees it. The delivery OTP shows only while out for delivery. */
export function toPatientOrder(
  o: PharmacyOrderDocument,
  openOtp: (sealed: string) => string | null,
): PharmacyOrderDto {
  const stamps = o as unknown as Stamped;
  return {
    id: o._id.toHexString(),
    number: o.number,
    status: o.status,
    fulfilment: o.fulfilment,
    items: o.items.map((i) => ({
      productId: i.productId.toHexString(),
      name: i.name,
      brand: i.brand ?? null,
      strength: i.strength ?? null,
      packSize: i.packSize ?? null,
      image: i.image ?? null,
      qty: i.qty,
      mrpPaise: i.mrpPaise,
      pricePaise: i.pricePaise,
      gstPercent: i.gstPercent as PharmacyOrderDto['items'][number]['gstPercent'],
      linePaise: i.linePaise,
      gstIncludedPaise: i.gstIncludedPaise,
      unavailable: i.removed === true || awaitingLine(o, i.productId),
    })),
    bill: o.bill,
    cod: toCodDto(o),
    payment: {
      method: o.payment.method,
      status: o.payment.status,
      paidAt: o.payment.paidAt ? o.payment.paidAt.toISOString() : null,
      refundedPaise: o.payment.refundedPaise,
      ...(o.payment.windowMinutes ? { windowMinutes: o.payment.windowMinutes } : {}),
    },
    note: o.note ?? null,
    reason: o.reason ?? null,
    statusHistory: o.statusHistory.map((h) => ({
      status: h.status,
      at: h.at.toISOString(),
      actor: h.actor,
      note: h.note ?? null,
    })),
    partialFill: toPartialFillDto(o),
    dispute: o.dispute
      ? {
          id: o.dispute.id.toHexString(),
          kind: o.dispute.kind as NonNullable<PharmacyOrderDto['dispute']>['kind'],
          status: o.dispute.status,
          openedAt: o.dispute.openedAt.toISOString(),
        }
      : null,
    placedAt: stamps.createdAt.toISOString(),
    updatedAt: stamps.updatedAt.toISOString(),
    shop: {
      slug: o.shop.slug,
      name: o.shop.name,
      phone: o.shop.phone,
      addressLine: o.shop.addressLine,
      city: o.shop.city,
    },
    address: (o.address as PharmacyOrderDto['address']) ?? null,
    phone: o.phone,
    deliveryOtp: o.status === 'out_for_delivery' ? openOtp(o.deliveryOtpSealed) : null,
    deliveryPersonName:
      o.status === 'out_for_delivery' || o.status === 'delivered' ? (o.deliveredByName ?? null) : null,
    ...patientHandover(o.deliveredTo),
    // A pickup order keeps its pickup code in the same sealed fields as the delivery OTP.
    pickupCode: o.status === 'ready_for_pickup' ? openOtp(o.deliveryOtpSealed) : null,
    pickupBy: pickupBy(o),
    canCancel: canTransition(o.status, 'cancelled', 'patient'),
  };
}

/**
 * Checkout and order creation (PH-43). The server rebuilds everything from the patient's cart:
 * the client's only number is `expectedTotalPaise`, compared with the server's total. Stock is
 * taken line by line through `PharmacyStockService.adjustStock` (each one atomic) and given back if
 * any later step fails. Nothing here logs items, an address, a phone or a note.
 *
 * For the stories after this one: `markPaid` (PH-44), `release` (reject, cancel, expiry; PH-44 to
 * PH-46), `moveTo` (every other status change) and `verifyDeliveryOtp` (PH-50). Every status
 * change goes through the shared `canTransition` and is one conditional update on the current
 * status, so two actors cannot both win.
 */
@Injectable()
export class PharmacyOrdersService {
  private readonly logger = new Logger(PharmacyOrdersService.name);
  private readonly sealer: ParamSealer;

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyCart.name) private readonly carts: Model<PharmacyCart>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(INTEGRATIONS_CONFIG) private readonly integrations: IntegrationsConfig,
    private readonly config: AppConfig,
    private readonly addresses: PharmacyAddressesService,
    private readonly stock: PharmacyStockService,
    private readonly refunds: PharmacyRefundService,
    @Optional() private readonly ledger?: PharmacyLedgerService,
    @Optional() private readonly notifications?: PharmacyNotificationsService,
    @Optional() private readonly fees?: PharmacyDeliveryFeeService,
    /** The saved payment window (AD-06). */
    @Optional() private readonly settings?: PlatformSettingsReader,
  ) {
    this.sealer = new ParamSealer(`pharmacy-delivery-otp:${config.get('HASH_PEPPER')}`);
  }

  // ---- Checkout ------------------------------------------------------------------------------

  async checkout(
    userId: string,
    body: unknown,
    idempotencyKey: string | undefined,
    now: Date = new Date(),
  ): Promise<CreatePharmacyOrderResponse> {
    if (!idempotencyKey || !IDEMPOTENCY_KEY_REGEX.test(idempotencyKey)) {
      throw validation([
        {
          path: 'Idempotency-Key',
          message: 'Send an Idempotency-Key header of 8 to 64 letters, digits, _ or -',
        },
      ]);
    }
    const req = zodCheck(CreatePharmacyOrderRequestSchema, body);
    if (!isPharmacyPaymentMethodEnabled(req.paymentMethod)) {
      throw validation([
        { path: 'paymentMethod', message: 'This payment method is not available' },
      ]);
    }
    const uid = new Types.ObjectId(userId);

    // The same key and request again is the same order, never a second one.
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify([
          req.fulfilment,
          req.addressId ?? null,
          req.phone,
          req.note ?? null,
          req.paymentMethod,
          req.expectedTotalPaise,
        ]),
      )
      .digest('hex');
    const prior = await this.orders.findOne({ userId: uid, idempotencyKey }).exec();
    if (prior) return this.replay(prior, requestHash);

    // ---- Rebuild from the cart ----
    const cart = await this.carts.findOne({ userId: uid }).exec();
    if (!cart || cart.items.length === 0) {
      throw validation([{ path: 'cart', message: 'Your cart is empty' }]);
    }
    const shop = await this.shops.findOne({ unitId: cart.unitId }).exec();
    if (
      !shop ||
      !shop.isListed ||
      !toShopCard(shop, { now, distanceKm: null, hasNear: false }).open
    ) {
      throw coded('SHOP_CLOSED', 'This pharmacy is closed right now');
    }

    const address =
      req.fulfilment === 'delivery' && req.addressId
        ? await this.addresses.ownedForOrder(userId, req.addressId)
        : null;
    const reason = this.notServiceable(shop, req.fulfilment, address);
    if (reason) {
      const details: PharmacyNotServiceableDetails = { reason };
      throw coded('NOT_SERVICEABLE', 'This pharmacy cannot serve you this way', details);
    }
    // PH-100: the delivery fee is resolved here from the platform slabs by distance; the client's
    // total is only compared below. Beyond the last slab the address is not deliverable.
    let feeOverride: number | undefined;
    if (this.fees && req.fulfilment === 'delivery') {
      const quote = await this.fees.quote(shop, address);
      if (!quote.fee) {
        const details: PharmacyNotServiceableDetails = { reason: 'outside_radius' };
        throw coded('NOT_SERVICEABLE', 'This pharmacy does not deliver this far', details);
      }
      feeOverride = quote.fee.feePaise;
    }

    const lines = await this.sellableLines(cart.items, shop);
    const short = lines.filter((l) => l.product.stock < l.qty);
    if (short.length > 0) {
      throw coded('OUT_OF_STOCK', 'Some items are not available in that quantity', {
        items: short.map((l) => ({
          productId: l.product._id.toHexString(),
          name: l.product.name,
          availableQty: Math.max(0, l.product.stock),
        })),
      });
    }

    const bill = computePharmacyBill(
      lines.map((l) => ({
        mrpPaise: l.product.mrpPaise,
        pricePaise: l.product.pricePaise,
        gstPercent: l.product.gstPercent,
        qty: l.qty,
        issue: null,
      })),
      {
        deliveryFeePaise: shop.delivery.feePaise,
        freeDeliveryAbovePaise: shop.delivery.freeAbovePaise ?? null,
        minOrderPaise: req.fulfilment === 'delivery' ? shop.delivery.minOrderPaise : 0,
      },
      req.fulfilment,
      feeOverride,
    );
    if (req.fulfilment === 'delivery' && bill.amountToMinimumPaise > 0) {
      throw coded('BELOW_MINIMUM', "The order is below this pharmacy's minimum", {
        minOrderPaise: bill.minOrderPaise,
        amountToMinimumPaise: bill.amountToMinimumPaise,
      });
    }
    if (req.paymentMethod === 'cod') this.assertCodAllowed(req.fulfilment, shop, bill.totalPaise);
    if (bill.totalPaise !== req.expectedTotalPaise) {
      // Nothing is reserved or charged: the client shows the new bill and asks again.
      throw coded('PRICE_CHANGED', 'The total changed. Check the new total and try again', {
        expectedTotalPaise: req.expectedTotalPaise,
        newTotalPaise: bill.totalPaise,
        bill,
      });
    }

    // ---- Take the stock ----
    const orderId = new Types.ObjectId();
    let number = newOrderNumber(now);
    const taken: Line[] = [];
    try {
      for (const l of lines) {
        await this.stock.adjustStock({
          unitId: shop.unitId.toHexString(),
          productId: l.product._id.toHexString(),
          delta: -l.qty,
          reason: 'order_placed',
          orderId: orderId.toHexString(),
          note: number,
        });
        taken.push(l);
      }
    } catch (e) {
      await this.restock(taken, shop.unitId, orderId, number);
      if (
        e instanceof AppException &&
        e.code === 'CONFLICT' &&
        typeof e.details?.['stock'] === 'number'
      ) {
        // Someone else bought the last of it between our check and the update.
        const line = lines[taken.length]!;
        throw coded('OUT_OF_STOCK', 'Some items are not available in that quantity', {
          items: [
            {
              productId: line.product._id.toHexString(),
              name: line.product.name,
              availableQty: e.details['stock'],
            },
          ],
        });
      }
      throw e;
    }

    // ---- Gateway order, then the order itself ----
    // Cash on delivery (PH-101) has no gateway order: Doqto staff collect the cash at the door.
    const isCod = req.paymentMethod === 'cod';
    let gateway: { gateway: 'demo' | 'razorpay'; orderId: string; amountPaise: number };
    try {
      gateway = isCod
        ? { gateway: 'demo', orderId: `cod:${number}`, amountPaise: bill.totalPaise }
        : await this.provider.createOrder({
            amountPaise: bill.totalPaise,
            receipt: number,
            notes: { orderNumber: number },
          });
    } catch (e) {
      await this.restock(taken, shop.unitId, orderId, number);
      throw e;
    }

    const otp = randomNumericCode(PHARMACY_DELIVERY_OTP_LENGTH);
    const itemsSnapshot = lines.map((l) => ({
      productId: l.product._id,
      name: l.product.name,
      brand: l.product.brand ?? null,
      strength: l.product.strength ?? null,
      packSize: l.product.packSize ?? null,
      image: l.product.images[0] ?? null,
      qty: l.qty,
      mrpPaise: l.product.mrpPaise,
      pricePaise: l.product.pricePaise,
      gstPercent: l.product.gstPercent,
      linePaise: l.product.pricePaise * l.qty,
      gstIncludedPaise: pharmacyGstIncludedPaise(
        l.product.pricePaise * l.qty,
        l.product.gstPercent,
      ),
    }));

    const windowMinutes = await this.settings?.paymentWindow('pharmacy');
    let created: PharmacyOrderDocument | undefined;
    for (let attempt = 0; attempt < NUMBER_ATTEMPTS && !created; attempt += 1) {
      try {
        created = await this.orders.create({
          _id: orderId,
          number,
          userId: uid,
          unitId: shop.unitId,
          shop: {
            slug: shop.slug,
            name: shop.name,
            phone: shop.phone,
            addressLine: shop.addressLine,
            city: shop.city,
          },
          fulfilment: req.fulfilment,
          items: itemsSnapshot,
          bill,
          address: address
            ? {
                name: address.name,
                phone: address.phone,
                line1: address.line1,
                line2: address.line2,
                city: address.city,
                state: address.state,
                pincode: address.pincode,
                location: address.location,
              }
            : null,
          phone: req.phone,
          note: req.note ?? null,
          payment: {
            method: req.paymentMethod,
            status: 'pending',
            gateway: gateway.gateway,
            gatewayOrderId: gateway.orderId,
            amountPaise: gateway.amountPaise,
            paymentId: null,
            paidAt: null,
            refundedPaise: 0,
            ...(windowMinutes ? { windowMinutes } : {}),
          },
          cod: isCod
            ? {
                amountDuePaise: bill.totalPaise,
                cashStatus: 'pending',
                cashCollectedPaise: 0,
                collectedAt: null,
                collectedBy: null,
                collectedDay: null,
                depositedAt: null,
                depositId: null,
              }
            : null,
          status: 'payment_pending',
          statusHistory: [{ status: 'payment_pending', at: now, actor: 'patient', note: null }],
          deliveryOtpHash: this.hashOtp(orderId, otp),
          deliveryOtpSealed: this.sealer.seal({ 0: otp }),
          idempotencyKey,
          requestHash,
          isDemo: this.config.isDemo,
        });
      } catch (e) {
        const key = (e as { keyPattern?: Record<string, unknown>; code?: number }).keyPattern;
        if ((e as { code?: number }).code === 11000 && key && 'number' in key) {
          number = newOrderNumber(now);
          continue;
        }
        // The same checkout arrived twice at once and the other one won: give ours back.
        await this.restock(taken, shop.unitId, orderId, number);
        if ((e as { code?: number }).code === 11000) {
          const winner = await this.orders.findOne({ userId: uid, idempotencyKey }).exec();
          if (winner) return this.replay(winner, requestHash);
        }
        throw e;
      }
    }
    if (!created) {
      await this.restock(taken, shop.unitId, orderId, number);
      throw conflict('Could not number the order. Try again.');
    }

    await this.carts.deleteOne({ userId: uid, unitId: shop.unitId }).exec();
    if (isCod) {
      // No payment to wait for: the existing `payment_pending` to `placed` move (the shop is
      // emailed and the patient told what to pay at the door). `payment.status` stays `pending`
      // until staff record the cash at delivery.
      const placed = await this.moveTo(created, 'placed', 'patient', { at: now });
      return this.checkoutResponse(placed);
    }
    return this.checkoutResponse(created);
  }

  /** Cash on delivery rules (PH-101): delivery only, the shop takes cash, and within the limit. */
  private assertCodAllowed(
    fulfilment: 'delivery' | 'pickup',
    shop: PharmacyShopDocument,
    totalPaise: number,
  ): void {
    if (fulfilment !== 'delivery') {
      throw validation([
        { path: 'paymentMethod', message: 'Cash on delivery is only for delivery orders' },
      ]);
    }
    if (!shop.codEnabled) {
      throw validation([
        { path: 'paymentMethod', message: 'This pharmacy does not take cash on delivery' },
      ]);
    }
    if (totalPaise > PHARMACY_COD_MAX_PAISE) {
      throw validation([
        {
          path: 'paymentMethod',
          message: `Cash on delivery is available up to Rs ${Math.floor(PHARMACY_COD_MAX_PAISE / 100)}. Pay online for this order`,
        },
      ]);
    }
  }

  private replay(prior: PharmacyOrderDocument, requestHash: string): CreatePharmacyOrderResponse {
    if (prior.requestHash !== requestHash) {
      throw conflict('This Idempotency-Key was already used with a different request');
    }
    return this.checkoutResponse(prior);
  }

  /** The order and the gateway order to pay (checkout, a replay of it, and a payment retry). */
  checkoutResponse(order: PharmacyOrderDocument): CreatePharmacyOrderResponse {
    if (order.payment.method === 'cod') return { order: this.present(order), payment: null };
    return {
      order: this.present(order),
      payment: {
        provider: order.payment.gateway,
        orderId: order.payment.gatewayOrderId,
        amount: order.payment.amountPaise,
        currency: 'INR',
        keyId:
          order.payment.gateway === 'razorpay' ? (this.integrations.razorpay.keyId ?? null) : null,
      },
    };
  }

  /** The patient's view of an order (the delivery OTP only while it is out for delivery). */
  present(order: PharmacyOrderDocument): PharmacyOrderDto {
    return toPatientOrder(order, (sealed) => this.openOtp(sealed));
  }

  // ---- Rules of checkout -----------------------------------------------------------------------

  private notServiceable(
    shop: PharmacyShopDocument,
    fulfilment: 'delivery' | 'pickup',
    address: { pincode: string; location: { coordinates: [number, number] } | null } | null,
  ): PharmacyNotServiceableDetails['reason'] | null {
    if (fulfilment === 'pickup') return shop.pickupEnabled ? null : 'pickup_off';
    if (!shop.delivery.enabled) return 'delivery_off';
    if (!address) return 'pincode_not_served';
    const area = shop.delivery.area;
    if (area.type === 'pincodes') {
      return area.pincodes.includes(address.pincode) ? null : 'pincode_not_served';
    }
    const c = shop.location?.coordinates;
    if (!address.location || c?.length !== 2) return 'outside_radius';
    const km = haversineKm(
      { lat: address.location.coordinates[1], lng: address.location.coordinates[0] },
      { lat: c[1], lng: c[0] },
    );
    return km <= area.radiusKm ? null : 'outside_radius';
  }

  /** Every cart line must still be sold: shown, from this shop, and not prescription-only. */
  private async sellableLines(
    items: readonly { productId: Types.ObjectId; qty: number }[],
    shop: PharmacyShopDocument,
  ): Promise<Line[]> {
    const docs = await this.products.find({ _id: { $in: items.map((i) => i.productId) } }).exec();
    const byId = new Map(docs.map((p) => [p._id.toHexString(), p]));
    const hidden = new Set(
      (
        await this.categories.find({ unitId: shop.unitId, active: false }, { _id: 1 }).lean().exec()
      ).map((c) => c._id.toHexString()),
    );
    const problems: { path: string; message: string }[] = [];
    const lines: Line[] = [];
    for (const item of items) {
      const id = item.productId.toHexString();
      const p = byId.get(id);
      if (
        !p ||
        !p.active ||
        !p.unitId.equals(shop.unitId) ||
        (p.categoryId && hidden.has(p.categoryId.toHexString()))
      ) {
        problems.push({
          path: `items.${id}`,
          message: 'This product can no longer be bought. Remove it from your cart',
        });
      } else if (p.prescriptionRequired) {
        problems.push({
          path: `items.${id}`,
          message: 'This medicine needs a prescription and cannot be bought online yet',
        });
      } else {
        lines.push({ product: p, qty: item.qty });
      }
    }
    if (problems.length > 0) throw validation(problems);
    return lines;
  }

  /** Gives the stock of lines already taken back. Never throws: a failure is logged by id only. */
  private async restock(
    lines: readonly Line[],
    unitId: Types.ObjectId,
    orderId: Types.ObjectId,
    number: string,
  ) {
    for (const l of lines) {
      try {
        await this.stock.adjustStock({
          unitId: unitId.toHexString(),
          productId: l.product._id.toHexString(),
          delta: l.qty,
          reason: 'order_cancelled',
          orderId: orderId.toHexString(),
          note: number,
        });
      } catch {
        this.logger.error(
          `Could not give stock back for order ${number}, product ${l.product._id.toHexString()}`,
        );
      }
    }
  }

  // ---- The patient's own orders (PH-46) -----------------------------------------------------------

  /** The patient's orders, the ones still open first, then newest first. Filter `all`, `active` or `past`. */
  async listMine(userId: string, rawQuery: unknown): Promise<PharmacyOrderPage> {
    const q = zodCheck(PharmacyOrderListQuerySchema, rawQuery);
    const offset = decodeOffset(q.cursor);
    const finished = PHARMACY_ORDER_STATUSES.filter((s) => isTerminalPharmacyStatus(s));
    const match: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
    if (q.filter === 'active') match['status'] = { $nin: finished };
    if (q.filter === 'past') match['status'] = { $in: finished };
    const rows = await this.orders
      .aggregate<PharmacyOrderDocument & { open: number }>([
        { $match: match },
        { $addFields: { open: { $cond: [{ $in: ['$status', finished] }, 0, 1] } } },
        { $sort: { open: -1, createdAt: -1, _id: -1 } },
        { $skip: offset },
        { $limit: q.limit + 1 },
      ])
      .exec();
    return {
      items: rows.slice(0, q.limit).map((o) => ({
        id: String(o._id),
        number: o.number,
        status: o.status,
        shopName: o.shop.name,
        itemCount: o.items.reduce((n, i) => n + i.qty, 0),
        totalPaise: o.bill.totalPaise,
        placedAt: (o as unknown as { createdAt: Date }).createdAt.toISOString(),
      })),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
    };
  }

  /** One of the patient's own orders; anyone else's is `NOT_FOUND`. */
  async getMine(userId: string, orderId: string): Promise<PharmacyOrderDto> {
    return this.present(await this.ownOrder(userId, orderId));
  }

  /**
   * The patient cancels, only where the shared table lets a patient (before the shop packs it).
   * Stock returns and a paid order is refunded (`release`). A stale read is `CONFLICT`.
   */
  async cancelMine(userId: string, orderId: string, body: unknown): Promise<PharmacyOrderDto> {
    const { reason } = zodCheck(CancelPharmacyOrderRequestSchema, body ?? {});
    const order = await this.ownOrder(userId, orderId);
    return this.present(await this.release(order, 'cancelled', 'patient', reason));
  }

  private async ownOrder(userId: string, orderId: string): Promise<PharmacyOrderDocument> {
    const found = isValidObjectId(orderId)
      ? await this.orders
          .findOne({ _id: new Types.ObjectId(orderId), userId: new Types.ObjectId(userId) })
          .exec()
      : null;
    if (!found) throw AppException.notFound('Order not found');
    return found;
  }

  // ---- For PH-44, PH-45, PH-46 and PH-50 ---------------------------------------------------------

  async byId(orderId: string): Promise<PharmacyOrderDocument> {
    const found = isValidObjectId(orderId) ? await this.orders.findById(orderId).exec() : null;
    if (!found) throw AppException.notFound('Order not found');
    return found;
  }

  /** The order a gateway order id belongs to (payment webhooks and the reconcile job). */
  findByGatewayOrderId(gatewayOrderId: string): Promise<PharmacyOrderDocument | null> {
    return this.orders
      .findOne({
        $or: [
          { 'payment.gatewayOrderId': gatewayOrderId },
          { 'payment.previousGatewayOrderIds': gatewayOrderId },
        ],
      })
      .exec();
  }

  /**
   * One status change: allowed only by `canTransition` for this actor, and applied only if the
   * order is still in the status it was read in (else `CONFLICT`: someone else moved it). Appends
   * to `statusHistory`. `set` carries the other fields of the change.
   */
  async moveTo(
    order: PharmacyOrderDocument,
    to: PharmacyOrderStatus,
    actor: PharmacyOrderActor,
    opts: {
      note?: string;
      set?: Record<string, unknown>;
      at?: Date;
      /** Extra conditions the order must still meet (for example an unlocked OTP). */
      where?: Record<string, unknown>;
    } = {},
  ): Promise<PharmacyOrderDocument> {
    if (!canTransition(order.status, to, actor)) {
      throw conflict(`This order cannot move from ${order.status} to ${to}`, {
        status: order.status,
      });
    }
    const updated = await this.orders
      .findOneAndUpdate(
        { _id: order._id, status: order.status, ...(opts.where ?? {}) },
        {
          $set: { status: to, ...(opts.set ?? {}) },
          $push: {
            statusHistory: {
              status: to,
              at: opts.at ?? new Date(),
              actor,
              note: opts.note ?? null,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This order changed. Refresh and try again.');
    // Money moved (payment arrived, order delivered): write the ledger (PH-60). Idempotent.
    if (to === 'placed' || to === 'delivered' || to === 'picked_up') {
      await this.ledger?.syncOrder(updated);
    }
    // Tell the patient or the shop (PH-54). Never throws, never changes the order.
    await this.notifications?.onOrderChange(order.status, updated);
    return updated;
  }

  /**
   * The payment arrived (PH-44: verify call or webhook): `payment_pending` to `placed`, once. An
   * order that is not `payment_pending` any more is returned unchanged (a repeated webhook is
   * fine); one that expired or was cancelled meanwhile stays so, and PH-44 refunds the capture.
   */
  async markPaid(
    order: PharmacyOrderDocument,
    paid: { paymentId: string; at?: Date },
    actor: Extract<PharmacyOrderActor, 'patient' | 'system'> = 'system',
  ): Promise<PharmacyOrderDocument> {
    if (order.status !== 'payment_pending') return order;
    try {
      return await this.moveTo(order, 'placed', actor, {
        at: paid.at,
        set: {
          'payment.status': 'paid',
          'payment.paymentId': paid.paymentId,
          'payment.paidAt': paid.at ?? new Date(),
        },
      });
    } catch (e) {
      // Lost the race to another confirmation of the same payment: that one did the work.
      if (e instanceof AppException && e.code === 'CONFLICT') {
        const fresh = await this.byId(order._id.toHexString());
        if (fresh.status !== 'payment_pending') return fresh;
      }
      throw e;
    }
  }

  /**
   * An order ends without being delivered (`rejected`, `cancelled` or `expired`): the status
   * moves once (atomically), then every line's stock is given back. If it was paid its payment
   * becomes `refund_pending`: PH-44 starts the refund. Calling it again on a finished order is
   * `CONFLICT` and never restocks twice.
   */
  async release(
    order: PharmacyOrderDocument,
    to: 'rejected' | 'cancelled' | 'expired',
    actor: PharmacyOrderActor,
    note?: string,
    /** More fields to set in the same update (for example the partial-fill outcome). */
    extraSet: Record<string, unknown> = {},
    /** Extra conditions the order must still meet when the update runs. */
    where?: Record<string, unknown>,
  ): Promise<PharmacyOrderDocument> {
    const set: Record<string, unknown> = { stockReleased: true, reason: note ?? null, ...extraSet };
    if (order.payment.status === 'paid') set['payment.status'] = 'refund_pending';
    const moved = await this.moveTo(order, to, actor, { note, set, where });
    // Lines a partial fill already took off the order had their stock returned then.
    const lines = moved.items
      .filter((i) => !i.removed)
      .map((i) => ({ productId: i.productId, qty: i.qty }));
    for (const l of lines) {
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
    // A paid order gets its money back now; if the gateway is down the retry job finishes it.
    if (set['payment.status'] === 'refund_pending') {
      await this.refunds.refundWhole(moved, note ?? `order ${to}`);
      // Answer with the order as it is after the refund.
      return (await this.orders.findById(moved._id).exec()) ?? moved;
    }
    return moved;
  }

  // ---- Delivery OTP ----------------------------------------------------------------------------

  private hashOtp(orderId: Types.ObjectId, otp: string): string {
    return hashSecret(
      this.config.get('HASH_PEPPER'),
      `pharmacy-delivery-otp:${orderId.toHexString()}`,
      otp,
    );
  }

  private openOtp(sealed: string): string | null {
    try {
      return this.sealer.open(sealed)[0] ?? null;
    } catch {
      return null;
    }
  }

  /** Whether `code` is the order's delivery OTP or pickup code (constant time). Attempt counting is the caller's. */
  verifyDeliveryOtp(order: PharmacyOrderDocument, code: string): boolean {
    return safeEqualHex(order.deliveryOtpHash, this.hashOtp(order._id, code));
  }
}
