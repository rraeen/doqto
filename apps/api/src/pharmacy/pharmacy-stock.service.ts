import {
  AdjustPharmacyStockRequestSchema,
  PHARMACY_STOCK_MAX,
  PharmacyStockMovementQuerySchema,
  type PharmacyMovementReason,
  type PharmacyStockAdjustmentResult,
  type PharmacyStockMovement as PharmacyStockMovementDto,
  type PharmacyStockMovementPage,
} from '@doqto/shared';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import { WorkspacesService } from '../console-auth/workspaces.service';
import {
  PharmacyProduct,
  StockMovement,
  type PharmacyProductDocument,
  type StockMovementDocument,
} from './pharmacy.schema';
import { PharmacyProductsService } from './pharmacy-products.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';

export interface StockChange {
  unitId: string;
  productId: string;
  /** Signed: positive adds, negative removes. Never 0. */
  delta: number;
  reason: PharmacyMovementReason;
  note?: string;
  /** Set when an order caused the change (phase 3). */
  orderId?: string;
  /** Who did it; leave out for the system. */
  actor?: { accountId: string; name: string | null };
}

const conflict = (message: string, details: Record<string, unknown>) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details);

export function toMovementDto(m: StockMovementDocument): PharmacyStockMovementDto {
  return {
    id: m._id.toHexString(),
    productId: m.productId.toHexString(),
    delta: m.delta,
    stockAfter: m.stockAfter,
    reason: m.reason,
    note: m.note ?? null,
    orderId: m.orderId ? m.orderId.toHexString() : null,
    actorName: m.actorName ?? null,
    at: m.at.toISOString(),
  };
}

/**
 * Stock changes (PH-16). The count on the product only ever changes through `adjustStock`, which
 * is one conditional update (so two requests for the last unit cannot both win and the count never
 * goes below 0) and always leaves a `stockMovements` row. The console route and, later, order
 * placement and cancellation both go through it.
 */
@Injectable()
export class PharmacyStockService {
  private readonly logger = new Logger(PharmacyStockService.name);

  constructor(
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(StockMovement.name) private readonly movements: Model<StockMovement>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly productsService: PharmacyProductsService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /**
   * Adds or removes stock and records why. `CONFLICT` with `details.stock` (the current count)
   * when the change would take the count below 0 or above the shelf limit; `NOT_FOUND` when the
   * product is not this shop's. If the movement cannot be written the change is taken back.
   */
  async adjustStock(
    change: StockChange,
  ): Promise<{ product: PharmacyProductDocument; movement: StockMovementDocument }> {
    if (!isValidObjectId(change.productId)) throw AppException.notFound('Product not found');
    const _id = new Types.ObjectId(change.productId);
    const unitId = new Types.ObjectId(change.unitId);
    if (!Number.isInteger(change.delta) || change.delta === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The change must be a whole number other than 0',
      );
    }
    const guard =
      change.delta < 0 ? { $gte: -change.delta } : { $lte: PHARMACY_STOCK_MAX - change.delta };
    const product = await this.products
      .findOneAndUpdate(
        { _id, unitId, stock: guard },
        { $inc: { stock: change.delta } },
        { new: true },
      )
      .exec();
    if (!product) {
      const current = await this.products.findOne({ _id, unitId }).exec();
      if (!current) throw AppException.notFound('Product not found');
      throw conflict(
        change.delta < 0
          ? `Only ${current.stock} in stock. You cannot remove ${-change.delta}.`
          : `Stock cannot go above ${PHARMACY_STOCK_MAX}.`,
        { stock: current.stock },
      );
    }
    try {
      const movement = await this.movements.create({
        productId: _id,
        unitId,
        delta: change.delta,
        stockAfter: product.stock,
        reason: change.reason,
        note: change.note,
        orderId: change.orderId ? new Types.ObjectId(change.orderId) : undefined,
        actorAccountId: change.actor ? new Types.ObjectId(change.actor.accountId) : undefined,
        actorName: change.actor?.name ?? undefined,
        at: new Date(),
      });
      return { product, movement };
    } catch (e) {
      // No movement, no change: put the count back (not transactional: a standalone database).
      await this.products
        .updateOne({ _id, unitId }, { $inc: { stock: -change.delta } })
        .exec()
        .catch((undoError: unknown) =>
          this.logger.error(
            `Could not undo a stock change on product ${change.productId}`,
            undoError,
          ),
        );
      throw e;
    }
  }

  async adjust(
    accountId: string,
    unitId: string,
    productId: string,
    body: unknown,
  ): Promise<PharmacyStockAdjustmentResult> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.stockWrite);
    // The request schema allows only the manual reasons; order and import reasons are the server's.
    const input = zodCheck(AdjustPharmacyStockRequestSchema, body);
    const account = await this.accounts.findById(accountId).select('name').exec();
    const { product, movement } = await this.adjustStock({
      unitId,
      productId,
      delta: input.delta,
      reason: input.reason,
      note: input.note,
      actor: { accountId, name: account?.name ?? null },
    });
    return {
      product: await this.productsService.present(unitId, product),
      movement: toMovementDto(movement),
    };
  }

  async history(
    accountId: string,
    unitId: string,
    productId: string,
    query: unknown,
  ): Promise<PharmacyStockMovementPage> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.stockRead);
    const q = zodCheck(PharmacyStockMovementQuerySchema, query);
    const uid = new Types.ObjectId(unitId);
    const owned = isValidObjectId(productId)
      ? await this.products.findOne({ _id: new Types.ObjectId(productId), unitId: uid }).exec()
      : null;
    if (!owned) throw AppException.notFound('Product not found');
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<StockMovement> = { productId: owned._id, unitId: uid };
    const rows = await this.movements
      .find(filter)
      .sort({ at: -1, _id: -1 })
      .skip(offset)
      .limit(q.limit + 1)
      .exec();
    return {
      items: rows.slice(0, q.limit).map(toMovementDto),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
    };
  }
}
