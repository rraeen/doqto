import {
  OBJECT_ID_REGEX,
  PHARMACY_CART_LINE_QTY_MAX,
  PharmacyProductsQuerySchema,
  pharmacyDiscountPercent,
  type Page,
  type PharmacyProductCard,
  type PharmacyProductDetail,
  type PharmacyStockStatus,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type FilterQuery } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { toShopCard } from './pharmacy-public.service';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  type PharmacyProductDocument,
  type PharmacyShopDocument,
} from './pharmacy.schema';

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const notFound = (what: string): AppException => AppException.notFound(`${what} not found`);

export function stockStatusOf(stock: number, lowStockAt: number): PharmacyStockStatus {
  if (stock <= 0) return 'out';
  return stock <= lowStockAt ? 'low' : 'in_stock';
}

/**
 * What patients see of a product. The exact stock never leaves the server: only `stockStatus`
 * and `maxQuantity` (stock capped at what one cart line may hold). No `unitId`, `isDemo`, SKU,
 * HSN or batches.
 */
export function toProductCard(p: PharmacyProductDocument, shopSlug: string): PharmacyProductCard {
  const maxQuantity = Math.max(0, Math.min(p.stock, PHARMACY_CART_LINE_QTY_MAX));
  return {
    id: p._id.toHexString(),
    shopSlug,
    name: p.name,
    brand: p.brand ?? null,
    generic: p.generic ?? null,
    strength: p.strength ?? null,
    form: p.form,
    packSize: p.packSize ?? null,
    imageUrl: p.images[0] ?? null,
    mrpPaise: p.mrpPaise,
    pricePaise: p.pricePaise,
    discountPercent: pharmacyDiscountPercent(p.mrpPaise, p.pricePaise),
    stockStatus: stockStatusOf(p.stock, p.lowStockAt),
    maxQuantity,
    // Prescription-only items are shown but not sold online yet (ADR 0007, 0008).
    prescriptionRequired: p.prescriptionRequired,
    canAddToCart: !p.prescriptionRequired && maxQuantity > 0,
  };
}

/** Public products (PH-32). Visible = the product is active, its category is not hidden and its shop is published. */
@Injectable()
export class PharmacyPublicProductsService {
  constructor(
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
  ) {}

  private async listedShop(slug: string): Promise<PharmacyShopDocument> {
    const shop = /^[a-z0-9-]{3,90}$/.test(slug)
      ? await this.shops
          .findOne({ slug, isListed: true })
          .select('-commissionPercent -isDemo')
          .exec()
      : null;
    if (!shop) throw notFound('Pharmacy');
    return shop;
  }

  /** Products whose category the shop hid are hidden too. */
  private async hiddenCategoryIds(unitId: Types.ObjectId): Promise<Types.ObjectId[]> {
    const rows = await this.categories.find({ unitId, active: false }, { _id: 1 }).lean().exec();
    return rows.map((c) => c._id);
  }

  async list(slug: string, raw: unknown): Promise<Page<PharmacyProductCard> & { total: number }> {
    const q = zodCheck(PharmacyProductsQuerySchema, raw);
    const shop = await this.listedShop(slug);
    const offset = decodeOffset(q.cursor);

    const filter: FilterQuery<PharmacyProduct> = { unitId: shop.unitId, active: true };
    const hidden = await this.hiddenCategoryIds(shop.unitId);
    if (q.category) {
      const cat = await this.categories
        .findOne({ unitId: shop.unitId, slug: q.category, active: true }, { _id: 1 })
        .lean()
        .exec();
      if (!cat) return { items: [], nextCursor: null, total: 0 };
      filter.categoryId = cat._id;
    } else if (hidden.length > 0) {
      // Products with no category are fine; only those in a hidden one are left out.
      filter.categoryId = { $nin: hidden };
    }
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ name: rx }, { brand: rx }, { generic: rx }];
    }
    if (q.inStock) filter.stock = { $gt: 0 };

    const [total, rows] = await Promise.all([
      this.products.countDocuments(filter).exec(),
      this.products
        .find(filter)
        .sort({ name: 1, _id: 1 })
        .collation({ locale: 'en', strength: 2 })
        .skip(offset)
        .limit(q.limit)
        .exec(),
    ]);
    return {
      items: rows.map((p) => toProductCard(p, shop.slug)),
      nextCursor: offset + rows.length < total ? encodeOffset(offset + rows.length) : null,
      total,
    };
  }

  async one(id: string, now: Date = new Date()): Promise<PharmacyProductDetail> {
    if (!OBJECT_ID_REGEX.test(id)) throw notFound('Product');
    const p = await this.products.findOne({ _id: new Types.ObjectId(id), active: true }).exec();
    if (!p) throw notFound('Product');
    const shop = await this.shops
      .findOne({ unitId: p.unitId, isListed: true })
      .select('-commissionPercent -isDemo')
      .exec();
    if (!shop) throw notFound('Product');
    const cat = p.categoryId
      ? await this.categories.findOne({ _id: p.categoryId, unitId: p.unitId }).lean().exec()
      : null;
    if (cat && !cat.active) throw notFound('Product');
    const card = toShopCard(shop, { now, distanceKm: null, hasNear: false });
    return {
      ...toProductCard(p, shop.slug),
      images: [...p.images],
      description: p.description ?? null,
      categoryName: cat?.name ?? null,
      categorySlug: cat?.slug ?? null,
      gstPercent: p.gstPercent,
      shop: {
        slug: shop.slug,
        name: shop.name,
        open: card.open,
        deliveryEnabled: card.deliveryEnabled,
        pickupEnabled: card.pickupEnabled,
      },
    };
  }
}
