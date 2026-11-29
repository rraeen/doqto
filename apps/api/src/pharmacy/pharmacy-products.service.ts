import {
  CreatePharmacyProductRequestSchema,
  PHARMACY_IMAGE_MAX_BYTES,
  PHARMACY_IMAGE_MIME_TYPES,
  PHARMACY_PRODUCT_IMAGES_MAX,
  PharmacyProductListQuerySchema,
  UpdatePharmacyProductRequestSchema,
  pharmacyStockFlags,
  type CreatePharmacyProductRequest,
  type PharmacyProduct as PharmacyProductDto,
  type UpdatePharmacyProductRequest,
  type PharmacyProductPage,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { storeOrReject, type UploadedBlob } from '../common/http/upload';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { EXTENSION_BY_TYPE, STORAGE_PROVIDER, type StorageProvider } from '../integrations';
import {
  PharmacyCategory,
  PharmacyProduct,
  StockMovement,
  type PharmacyProductDocument,
} from './pharmacy.schema';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';
import { isRestrictedDrug, RESTRICTED_DRUG_MESSAGE } from './restricted-drugs';

const validation = (path: string, message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
    issues: [{ path, message }],
  });

const conflict = (message: string, details?: Record<string, unknown>) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details);

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Timestamped = { createdAt: Date; updatedAt: Date };

function toDto(p: PharmacyProductDocument, categoryName: string | null): PharmacyProductDto {
  const flags = pharmacyStockFlags(p.stock, p.lowStockAt);
  const stamps = p as unknown as Timestamped;
  return {
    id: p._id.toHexString(),
    sku: p.sku ?? null,
    categoryId: p.categoryId ? p.categoryId.toHexString() : null,
    categoryName,
    name: p.name,
    brand: p.brand ?? null,
    generic: p.generic ?? null,
    strength: p.strength ?? null,
    form: p.form,
    packSize: p.packSize ?? null,
    images: [...p.images],
    description: p.description ?? null,
    mrpPaise: p.mrpPaise,
    pricePaise: p.pricePaise,
    gstPercent: p.gstPercent,
    hsn: p.hsn ?? null,
    prescriptionRequired: p.prescriptionRequired,
    stock: p.stock,
    lowStockAt: p.lowStockAt,
    outOfStock: flags.outOfStock,
    lowStock: flags.lowStock,
    batches: p.batches.map((b) => ({ batchNo: b.batchNo, expiry: b.expiry, qty: b.qty })),
    active: p.active,
    adminHidden:
      p.adminHiddenAt && p.adminHiddenReason
        ? { reason: p.adminHiddenReason, at: p.adminHiddenAt.toISOString() }
        : null,
    createdAt: stamps.createdAt.toISOString(),
    updatedAt: stamps.updatedAt.toISOString(),
  };
}

/**
 * The shop's products in the console (PH-15). The pharmacy is named in the path; reading is for
 * any member, changing for the owner (until PH-22). Rules enforced here: price at most MRP, the
 * category belongs to this shop, SKU unique in the shop, no restricted (Schedule H, H1, X) drug,
 * up to five pictures. Stock is only set when a product is created (an opening movement); every
 * later change goes through the stock route (PH-16).
 */
@Injectable()
export class PharmacyProductsService {
  constructor(
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(StockMovement.name) private readonly movements: Model<StockMovement>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly workspaces: WorkspacesService,
  ) {}

  private names(unitId: string, ids: Types.ObjectId[]): Promise<Map<string, string>> {
    if (ids.length === 0) return Promise.resolve(new Map());
    return this.categories
      .find({ unitId: new Types.ObjectId(unitId), _id: { $in: ids } })
      .exec()
      .then((rows) => new Map(rows.map((c) => [c._id.toHexString(), c.name] as const)));
  }

  /** The product as the console reads it (with its category name). */
  async present(unitId: string, p: PharmacyProductDocument): Promise<PharmacyProductDto> {
    const names = await this.names(unitId, p.categoryId ? [p.categoryId] : []);
    return toDto(p, p.categoryId ? (names.get(p.categoryId.toHexString()) ?? null) : null);
  }

  /** The category must be one of this shop's. */
  private async ownCategory(unitId: string, categoryId: string): Promise<Types.ObjectId> {
    const found = isValidObjectId(categoryId)
      ? await this.categories
          .findOne({ _id: new Types.ObjectId(categoryId), unitId: new Types.ObjectId(unitId) })
          .exec()
      : null;
    if (!found) throw validation('categoryId', 'Choose one of your categories');
    return found._id;
  }

  private async find(unitId: string, productId: string): Promise<PharmacyProductDocument> {
    const found = isValidObjectId(productId)
      ? await this.products
          .findOne({ _id: new Types.ObjectId(productId), unitId: new Types.ObjectId(unitId) })
          .exec()
      : null;
    if (!found) throw AppException.notFound('Product not found');
    return found;
  }

  private static refuseRestricted(fields: {
    name?: string | null;
    brand?: string | null;
    generic?: string | null;
  }): void {
    if (isRestrictedDrug(fields)) throw validation('name', RESTRICTED_DRUG_MESSAGE);
  }

  private static skuTaken(e: unknown): AppException | undefined {
    return (e as { code?: number }).code === 11000
      ? conflict('Another product in your shop already has this SKU.')
      : undefined;
  }

  // ---- list and read -------------------------------------------------------------------------

  async list(accountId: string, unitId: string, query: unknown): Promise<PharmacyProductPage> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsRead);
    const q = zodCheck(PharmacyProductListQuerySchema, query);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyProduct> = { unitId: new Types.ObjectId(unitId) };
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ name: rx }, { brand: rx }, { generic: rx }];
    }
    if (q.categoryId) filter.categoryId = new Types.ObjectId(q.categoryId);
    if (q.status !== 'all') filter.active = q.status === 'active';
    if (q.stock === 'out') filter.stock = 0;
    if (q.stock === 'low') {
      filter.stock = { $gt: 0 };
      filter.$expr = { $lte: ['$stock', '$lowStockAt'] };
    }
    const [rows, total] = await Promise.all([
      this.products
        .find(filter)
        .sort({ name: 1, _id: 1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.products.countDocuments(filter).exec(),
    ]);
    const page = rows.slice(0, q.limit);
    const names = await this.names(
      unitId,
      page.flatMap((p) => (p.categoryId ? [p.categoryId] : [])),
    );
    return {
      items: page.map((p) =>
        toDto(p, p.categoryId ? (names.get(p.categoryId.toHexString()) ?? null) : null),
      ),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async get(accountId: string, unitId: string, productId: string): Promise<PharmacyProductDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsRead);
    return this.present(unitId, await this.find(unitId, productId));
  }

  // ---- create, update, hide --------------------------------------------------------------------

  async create(accountId: string, unitId: string, body: unknown): Promise<PharmacyProductDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsWrite);
    return this.insert(accountId, unitId, zodCheck(CreatePharmacyProductRequestSchema, body));
  }

  /**
   * Adds a product that has already passed the request schema (the console route and the CSV
   * import both end here). Checks the restricted-drug block and the category, and writes the
   * opening movement when `stock` is above 0.
   */
  async insert(
    accountId: string,
    unitId: string,
    input: CreatePharmacyProductRequest,
  ): Promise<PharmacyProductDto> {
    PharmacyProductsService.refuseRestricted(input);
    const categoryId = input.categoryId
      ? await this.ownCategory(unitId, input.categoryId)
      : undefined;
    let created: PharmacyProductDocument;
    try {
      created = await this.products.create({
        unitId: new Types.ObjectId(unitId),
        categoryId,
        sku: input.sku ?? undefined,
        name: input.name,
        brand: input.brand ?? undefined,
        generic: input.generic ?? undefined,
        strength: input.strength ?? undefined,
        form: input.form,
        packSize: input.packSize ?? undefined,
        description: input.description ?? undefined,
        mrpPaise: input.mrpPaise,
        pricePaise: input.pricePaise,
        gstPercent: input.gstPercent,
        hsn: input.hsn ?? undefined,
        prescriptionRequired: input.prescriptionRequired,
        stock: input.stock,
        lowStockAt: input.lowStockAt,
        batches: input.batches,
        active: input.active,
      });
    } catch (e) {
      throw PharmacyProductsService.skuTaken(e) ?? e;
    }
    if (input.stock > 0) {
      try {
        await this.movements.create({
          productId: created._id,
          unitId: created.unitId,
          delta: input.stock,
          stockAfter: input.stock,
          reason: 'received',
          note: 'Opening stock',
          actorAccountId: new Types.ObjectId(accountId),
          at: new Date(),
        });
      } catch (e) {
        // A count with no movement behind it would break the history: undo the product.
        await this.products.deleteOne({ _id: created._id }).exec();
        throw e;
      }
    }
    return this.present(unitId, created);
  }

  async update(
    accountId: string,
    unitId: string,
    productId: string,
    body: unknown,
  ): Promise<PharmacyProductDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsWrite);
    return this.applyUpdate(unitId, productId, zodCheck(UpdatePharmacyProductRequestSchema, body));
  }

  /** Changes a product with a request that has already passed the schema (never touches stock). */
  async applyUpdate(
    unitId: string,
    productId: string,
    input: UpdatePharmacyProductRequest,
  ): Promise<PharmacyProductDto> {
    const product = await this.find(unitId, productId);
    // The Doqto team took this product down: only the team can put it back (PH-23).
    if (product.adminHiddenAt && input.active === true) {
      throw conflict('Doqto has hidden this product. See the reason on the product.');
    }

    // A lone price is checked against the stored other one.
    const mrp = input.mrpPaise ?? product.mrpPaise;
    const price = input.pricePaise ?? product.pricePaise;
    if (price > mrp)
      throw validation('pricePaise', 'The selling price cannot be more than the MRP');

    PharmacyProductsService.refuseRestricted({
      name: input.name ?? product.name,
      brand: input.brand === undefined ? product.brand : input.brand,
      generic: input.generic === undefined ? product.generic : input.generic,
    });

    const { categoryId, ...fields } = input;
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      if (value === null) unset[key] = '';
      else set[key] = value;
    }
    if (categoryId === null) unset['categoryId'] = '';
    else if (categoryId !== undefined)
      set['categoryId'] = await this.ownCategory(unitId, categoryId);

    const update: Record<string, unknown> = {};
    if (Object.keys(set).length > 0) update['$set'] = set;
    if (Object.keys(unset).length > 0) update['$unset'] = unset;
    try {
      const saved = await this.products
        .findOneAndUpdate({ _id: product._id, unitId: product.unitId }, update, { new: true })
        .exec();
      if (!saved) throw AppException.notFound('Product not found');
      return this.present(unitId, saved);
    } catch (e) {
      throw PharmacyProductsService.skuTaken(e) ?? e;
    }
  }

  /** Hides the product from patients. Its history and stock record stay. */
  async hide(accountId: string, unitId: string, productId: string): Promise<void> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsWrite);
    const product = await this.find(unitId, productId);
    await this.products
      .updateOne({ _id: product._id, unitId: product.unitId }, { $set: { active: false } })
      .exec();
  }

  // ---- images ----------------------------------------------------------------------------------

  async addImage(
    accountId: string,
    unitId: string,
    productId: string,
    file: UploadedBlob,
  ): Promise<PharmacyProductDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsWrite);
    const product = await this.find(unitId, productId);
    if (!(PHARMACY_IMAGE_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
      throw validation('file', 'Use a JPEG, PNG or WebP picture');
    }
    if (file.size > PHARMACY_IMAGE_MAX_BYTES || file.buffer.length > PHARMACY_IMAGE_MAX_BYTES) {
      throw validation('file', 'The picture must be 2 MB or smaller');
    }
    if (product.images.length >= PHARMACY_PRODUCT_IMAGES_MAX) {
      throw conflict(`A product can have up to ${PHARMACY_PRODUCT_IMAGES_MAX} pictures.`, {
        max: PHARMACY_PRODUCT_IMAGES_MAX,
      });
    }
    const stored = await storeOrReject(() =>
      this.storage.putPublic({
        key: `pharmacy/${unitId}/products/${productId}/${Date.now()}-${randomBytes(3).toString('hex')}.${EXTENSION_BY_TYPE[file.mimetype] ?? 'bin'}`,
        body: file.buffer,
        contentType: file.mimetype,
      }),
    );
    // Only add while there is still room, so two uploads at once cannot pass the limit.
    const saved = await this.products
      .findOneAndUpdate(
        {
          _id: product._id,
          unitId: product.unitId,
          [`images.${PHARMACY_PRODUCT_IMAGES_MAX - 1}`]: { $exists: false },
        },
        { $push: { images: stored.url } },
        { new: true },
      )
      .exec();
    if (!saved) {
      throw conflict(`A product can have up to ${PHARMACY_PRODUCT_IMAGES_MAX} pictures.`, {
        max: PHARMACY_PRODUCT_IMAGES_MAX,
      });
    }
    return this.present(unitId, saved);
  }

  /** Takes the picture off the product. The first picture left becomes the main one. */
  async removeImage(
    accountId: string,
    unitId: string,
    productId: string,
    index: string,
  ): Promise<PharmacyProductDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.productsWrite);
    const product = await this.find(unitId, productId);
    const i = /^\d+$/.test(index) ? Number(index) : -1;
    const url = product.images[i];
    if (url === undefined) throw AppException.notFound('Picture not found');
    const saved = await this.products
      .findOneAndUpdate(
        { _id: product._id, unitId: product.unitId, [`images.${i}`]: url },
        { $set: { images: product.images.filter((_, j) => j !== i) } },
        { new: true },
      )
      .exec();
    if (!saved) throw conflict('The pictures changed. Refresh and try again.');
    return this.present(unitId, saved);
  }
}
