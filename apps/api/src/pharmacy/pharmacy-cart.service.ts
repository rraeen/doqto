import {
  AddPharmacyCartItemRequestSchema,
  PHARMACY_CART_LINES_MAX,
  PHARMACY_CART_LINE_QTY_MAX,
  PharmacyCartQuerySchema,
  PutPharmacyCartRequestSchema,
  UpdatePharmacyCartItemRequestSchema,
  OBJECT_ID_REGEX,
  computePharmacyBill,
  pharmacyGstIncludedPaise,
  type PharmacyCart as PharmacyCartDto,
  type PharmacyCartBlocker,
  type PharmacyCartConflictDetails,
  type PharmacyCartLine,
  type PharmacyCartLineIssue,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { PharmacyAddressesService } from './pharmacy-addresses.service';
import { PharmacyCart, type PharmacyCartDocument } from './pharmacy-cart.schema';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';
import { toShopCard } from './pharmacy-public.service';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  type PharmacyProductDocument,
  type PharmacyShopDocument,
} from './pharmacy.schema';

type Fulfilment = 'delivery' | 'pickup';
interface Item {
  productId: Types.ObjectId;
  qty: number;
}

const conflict = (details: PharmacyCartConflictDetails, message: string): AppException =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details as Record<string, unknown>);

const notFound = (what: string): AppException => AppException.notFound(`${what} not found`);

const validation = (path: string, message: string): AppException =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
    issues: [{ path, message }],
  });

/** The most of one product a line can hold now: the stock, capped at the line limit. */
export const lineCap = (stock: number): number =>
  Math.max(0, Math.min(stock, PHARMACY_CART_LINE_QTY_MAX));

const objectId = (id: string, what: string): Types.ObjectId => {
  if (!OBJECT_ID_REGEX.test(id)) throw notFound(what);
  return new Types.ObjectId(id);
};

/**
 * The patient's pharmacy cart (PH-33). The cart stores product ids and quantities only. Every
 * answer is built fresh: today's price, today's stock, today's visibility, and the bill from
 * the shared `computePharmacyBill`. The client's totals are never read, and nothing about the
 * contents is logged.
 */
@Injectable()
export class PharmacyCartService {
  constructor(
    @InjectModel(PharmacyCart.name) private readonly carts: Model<PharmacyCart>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    // PH-100: without them the shop's own fee applies (kept so older wiring and specs still work).
    @Optional() private readonly fees?: PharmacyDeliveryFeeService,
    @Optional() private readonly addresses?: PharmacyAddressesService,
  ) {}

  // ---- Reads -------------------------------------------------------------------------------

  async get(
    userId: string,
    rawQuery: unknown = {},
    now: Date = new Date(),
  ): Promise<PharmacyCartDto> {
    const { fulfilment, addressId } = zodCheck(PharmacyCartQuerySchema, rawQuery);
    return this.view(userId, fulfilment, now, addressId);
  }

  private async view(
    userId: string,
    fulfilment: Fulfilment = 'delivery',
    now: Date = new Date(),
    addressId?: string,
  ): Promise<PharmacyCartDto> {
    const cart = await this.carts.findOne({ userId: new Types.ObjectId(userId) }).exec();
    return this.build(cart, fulfilment, now, addressId);
  }

  private async build(
    cart: PharmacyCartDocument | null,
    fulfilment: Fulfilment,
    now: Date,
    addressId?: string,
  ): Promise<PharmacyCartDto> {
    const emptyBill = computePharmacyBill(
      [],
      { deliveryFeePaise: 0, freeDeliveryAbovePaise: null, minOrderPaise: 0 },
      fulfilment,
    );
    const shop = cart
      ? await this.shops
          .findOne({ unitId: cart.unitId })
          .select('-commissionPercent -isDemo')
          .exec()
      : null;
    if (!cart || cart.items.length === 0 || !shop) {
      return {
        shop: null,
        lines: [],
        bill: emptyBill,
        blockers: ['empty'],
        canCheckout: false,
        itemCount: 0,
        updatedAt: cart ? cartTime(cart) : null,
      };
    }

    const listed = shop.isListed;
    const docs = await this.products
      .find({ _id: { $in: cart.items.map((i) => i.productId) } })
      .exec();
    const byId = new Map(docs.map((p) => [p._id.toHexString(), p]));
    const hidden = await this.hiddenCategories(cart.unitId);

    const lines: PharmacyCartLine[] = cart.items.map((item) => {
      const p = byId.get(item.productId.toHexString());
      return toLine(
        item,
        p,
        listed && p !== undefined && p.unitId.equals(cart.unitId) && visible(p, hidden),
      );
    });

    const card = toShopCard(shop, { now, distanceKm: null, hasNear: false });
    const open = listed && card.open;
    // PH-100: the delivery fee comes from the platform slabs, by distance to the chosen address.
    // Without an address it is the first slab ("from"). Never from the client.
    let feeOverride: number | undefined;
    let delivery: PharmacyCartDto['delivery'] = null;
    if (this.fees) {
      feeOverride = await this.fees.fromFeePaise();
      if (fulfilment === 'delivery' && addressId && this.addresses) {
        const address = await this.addresses.ownedForOrder(cart.userId.toHexString(), addressId);
        const quote = await this.fees.quote(shop, address);
        delivery = {
          distanceKm: quote.distanceKm,
          distanceKnown: quote.fee ? quote.fee.distanceKnown : true,
          deliverable: quote.fee !== null,
        };
        if (quote.fee) feeOverride = quote.fee.feePaise;
      }
    }
    const bill = computePharmacyBill(
      lines.map((l) => ({
        mrpPaise: l.mrpPaise,
        pricePaise: l.pricePaise,
        gstPercent: l.gstPercent,
        qty: l.qty,
        issue: l.issue,
      })),
      {
        deliveryFeePaise: shop.delivery.feePaise,
        freeDeliveryAbovePaise: shop.delivery.freeAbovePaise ?? null,
        // The minimum order is a delivery rule.
        minOrderPaise: fulfilment === 'delivery' ? shop.delivery.minOrderPaise : 0,
      },
      fulfilment,
      feeOverride,
    );

    const blockers: PharmacyCartBlocker[] = [];
    if (lines.some((l) => l.issue !== null)) blockers.push('unavailable_items');
    if (bill.amountToMinimumPaise > 0) blockers.push('below_minimum');
    if (!open) blockers.push('shop_closed');
    if (fulfilment === 'delivery' && !shop.delivery.enabled) blockers.push('delivery_off');
    if (delivery && !delivery.deliverable) blockers.push('outside_radius');

    return {
      shop: {
        slug: shop.slug,
        name: shop.name,
        open,
        deliveryEnabled: shop.delivery.enabled,
        pickupEnabled: shop.pickupEnabled,
        codEnabled: shop.codEnabled,
      },
      lines,
      bill,
      blockers,
      canCheckout: blockers.length === 0,
      itemCount: lines.reduce((n, l) => n + l.qty, 0),
      updatedAt: cartTime(cart),
      delivery,
    };
  }

  private async hiddenCategories(unitId: Types.ObjectId): Promise<Set<string>> {
    const rows = await this.categories.find({ unitId, active: false }, { _id: 1 }).lean().exec();
    return new Set(rows.map((c) => c._id.toHexString()));
  }

  // ---- Changes -----------------------------------------------------------------------------

  async add(userId: string, body: unknown): Promise<PharmacyCartDto> {
    const req = zodCheck(AddPharmacyCartItemRequestSchema, body);
    const { product, shop } = await this.buyable(objectId(req.productId, 'Product'));
    const uid = new Types.ObjectId(userId);
    const cart = await this.carts.findOne({ userId: uid }).exec();

    let items: Item[] = [];
    if (cart && cart.items.length > 0) {
      if (!cart.unitId.equals(product.unitId)) {
        if (!req.replace) throw await this.differentShop(cart, shop);
      } else {
        items = cart.items.map((i) => ({ productId: i.productId, qty: i.qty }));
      }
    }
    const have = items.find((i) => i.productId.equals(product._id));
    const cap = lineCap(product.stock);
    const wanted = (have?.qty ?? 0) + req.qty;
    if (wanted > cap) {
      throw conflict(
        {
          reason: 'not_enough_stock',
          availableQty: Math.max(0, cap - (have?.qty ?? 0)),
          productId: product._id.toHexString(),
        },
        'Not enough stock for that quantity',
      );
    }
    if (have) have.qty = wanted;
    else {
      if (items.length >= PHARMACY_CART_LINES_MAX) {
        throw validation('productId', `A cart holds at most ${PHARMACY_CART_LINES_MAX} products`);
      }
      items.push({ productId: product._id, qty: req.qty });
    }
    await this.save(uid, product.unitId, items);
    return this.view(userId);
  }

  async update(userId: string, productId: string, body: unknown): Promise<PharmacyCartDto> {
    const { qty } = zodCheck(UpdatePharmacyCartItemRequestSchema, body);
    const pid = objectId(productId, 'Cart line');
    const uid = new Types.ObjectId(userId);
    const cart = await this.carts.findOne({ userId: uid }).exec();
    const line = cart?.items.find((i) => i.productId.equals(pid));
    if (!cart || !line) throw notFound('Cart line');

    const { product } = await this.buyable(pid).catch((e: unknown) => {
      // A product that went away since it was added: the line is shown as unavailable, and
      // changing its quantity makes no sense.
      if (e instanceof AppException && e.getStatus() === HttpStatus.NOT_FOUND) {
        throw conflict({ reason: 'unavailable', productId }, 'This product is no longer available');
      }
      throw e;
    });
    const cap = lineCap(product.stock);
    if (qty > cap) {
      throw conflict(
        { reason: 'not_enough_stock', availableQty: cap, productId },
        'Not enough stock for that quantity',
      );
    }
    await this.save(
      uid,
      cart.unitId,
      cart.items.map((i) => ({
        productId: i.productId,
        qty: i.productId.equals(pid) ? qty : i.qty,
      })),
    );
    return this.view(userId);
  }

  async remove(userId: string, productId: string): Promise<PharmacyCartDto> {
    const uid = new Types.ObjectId(userId);
    if (OBJECT_ID_REGEX.test(productId)) {
      const pid = new Types.ObjectId(productId);
      const cart = await this.carts.findOne({ userId: uid }).exec();
      if (cart) {
        const items = cart.items
          .filter((i) => !i.productId.equals(pid))
          .map((i) => ({ productId: i.productId, qty: i.qty }));
        if (items.length === 0) await this.carts.deleteOne({ userId: uid }).exec();
        else if (items.length !== cart.items.length) await this.save(uid, cart.unitId, items);
      }
    }
    return this.view(userId);
  }

  async clear(userId: string): Promise<PharmacyCartDto> {
    await this.carts.deleteOne({ userId: new Types.ObjectId(userId) }).exec();
    return this.view(userId);
  }

  async put(userId: string, body: unknown): Promise<PharmacyCartDto> {
    const req = zodCheck(PutPharmacyCartRequestSchema, body);
    const uid = new Types.ObjectId(userId);
    const shop = /^[a-z0-9-]{3,90}$/.test(req.shopSlug)
      ? await this.shops
          .findOne({ slug: req.shopSlug, isListed: true })
          .select('-commissionPercent -isDemo')
          .exec()
      : null;
    if (!shop) throw notFound('Pharmacy');

    const items: Item[] = [];
    for (const [i, line] of req.items.entries()) {
      const pid = objectId(line.productId, 'Product');
      const { product } = await this.buyable(pid);
      if (!product.unitId.equals(shop.unitId)) {
        throw validation(`items.${i}.productId`, 'This product is not from that shop');
      }
      const cap = lineCap(product.stock);
      if (line.qty > cap) {
        throw conflict(
          { reason: 'not_enough_stock', availableQty: cap, productId: line.productId },
          'Not enough stock for that quantity',
        );
      }
      items.push({ productId: pid, qty: line.qty });
    }

    const cart = await this.carts.findOne({ userId: uid }).exec();
    if (
      items.length > 0 &&
      cart &&
      cart.items.length > 0 &&
      !cart.unitId.equals(shop.unitId) &&
      !req.replace
    ) {
      throw await this.differentShop(cart, shop);
    }
    if (items.length === 0) await this.carts.deleteOne({ userId: uid }).exec();
    else await this.save(uid, shop.unitId, items);
    return this.view(userId);
  }

  // ---- Helpers -----------------------------------------------------------------------------

  /**
   * A product the patient may put in a cart now: it exists, is shown (active, category not
   * hidden) and its shop is published, else 404 (as on the product page). A prescription-only
   * product is `prescription_required`; one with no stock is `unavailable`.
   */
  private async buyable(
    id: Types.ObjectId,
  ): Promise<{ product: PharmacyProductDocument; shop: PharmacyShopDocument }> {
    const product = await this.products.findOne({ _id: id, active: true }).exec();
    if (!product) throw notFound('Product');
    const shop = await this.shops
      .findOne({ unitId: product.unitId, isListed: true })
      .select('-commissionPercent -isDemo')
      .exec();
    if (!shop) throw notFound('Product');
    if (!visible(product, await this.hiddenCategories(product.unitId))) throw notFound('Product');
    const productId = product._id.toHexString();
    if (product.prescriptionRequired) {
      throw conflict(
        { reason: 'prescription_required', productId },
        'This medicine needs a prescription and cannot be bought online yet',
      );
    }
    if (product.stock <= 0) {
      throw conflict({ reason: 'unavailable', productId }, 'This product is out of stock');
    }
    return { product, shop };
  }

  private async differentShop(
    cart: PharmacyCartDocument,
    requested: PharmacyShopDocument,
  ): Promise<AppException> {
    const current = await this.shops
      .findOne({ unitId: cart.unitId }, { slug: 1, name: 1 })
      .lean()
      .exec();
    return conflict(
      {
        reason: 'different_shop',
        currentShop: current ? { slug: current.slug, name: current.name } : null,
        requestedShop: { slug: requested.slug, name: requested.name },
        currentItemCount: cart.items.length,
      },
      'Your cart has products from another pharmacy',
    );
  }

  private async save(userId: Types.ObjectId, unitId: Types.ObjectId, items: Item[]): Promise<void> {
    const write = () =>
      this.carts.updateOne({ userId }, { $set: { unitId, items } }, { upsert: true }).exec();
    try {
      await write();
    } catch (e) {
      // Two first adds at once: the second finds the cart the first made.
      if ((e as { code?: number }).code === 11000) await write();
      else throw e;
    }
  }
}

const cartTime = (cart: PharmacyCartDocument): string | null => {
  const at = (cart as unknown as { updatedAt?: Date }).updatedAt;
  return at ? at.toISOString() : null;
};

function visible(p: PharmacyProductDocument, hidden: Set<string>): boolean {
  return p.active && !(p.categoryId && hidden.has(p.categoryId.toHexString()));
}

/** One line, priced and checked now. `shown` is false when the product or shop is gone from the site. */
function toLine(
  item: Item,
  p: PharmacyProductDocument | undefined,
  shown: boolean,
): PharmacyCartLine {
  const issue = lineIssue(item.qty, p, shown);
  const price = p?.pricePaise ?? 0;
  const linePaise = price * item.qty;
  const gst = p?.gstPercent ?? 0;
  return {
    productId: item.productId.toHexString(),
    name: p?.name ?? 'Unavailable product',
    strength: p?.strength ?? null,
    packSize: p?.packSize ?? null,
    imageUrl: p?.images[0] ?? null,
    qty: item.qty,
    mrpPaise: p?.mrpPaise ?? 0,
    pricePaise: price,
    gstPercent: gst,
    linePaise,
    gstIncludedPaise: pharmacyGstIncludedPaise(linePaise, gst),
    availableQty: issue === null || issue === 'not_enough_stock' ? lineCap(p?.stock ?? 0) : 0,
    issue,
  };
}

function lineIssue(
  qty: number,
  p: PharmacyProductDocument | undefined,
  shown: boolean,
): PharmacyCartLineIssue | null {
  if (!p || !shown) return 'unavailable';
  if (p.prescriptionRequired) return 'prescription_required';
  if (p.stock <= 0) return 'out_of_stock';
  if (qty > lineCap(p.stock)) return 'not_enough_stock';
  return null;
}
