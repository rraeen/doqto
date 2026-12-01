import {
  AdminPharmacyProductsQuerySchema,
  SetPharmacyCommissionRequestSchema,
  SuspendPharmacyRequestSchema,
  type PharmacyCommissionHistory as CommissionHistoryDto,
  HidePharmacyProductRequestSchema,
  OBJECT_ID_REGEX,
  UNIT_STATUSES,
  type AdminPharmacyDetail,
  type AdminPharmacyList,
  type AdminPharmacyProduct,
  type AdminPharmacyProductPage,
  type AdminPharmacySummary,
  type UnitStatus,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { Organization, Unit } from '../console-auth/organization.schema';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { stockStatusOf } from './pharmacy-public-products.service';
import {
  PharmacyCommissionHistory,
  PharmacyProduct,
  PharmacyShop,
  type PharmacyProductDocument,
  type PharmacyShopDocument,
} from './pharmacy.schema';

/** The fixed text of the takedown email is the provider's; it carries no parameters (ADR 0011). */
export const PRODUCT_HIDDEN_EMAIL = 'pharmacy_product_hidden';
/** Parameter: the new percent only (PH-64). */
export const COMMISSION_CHANGED_EMAIL = 'pharmacy_commission_changed';
/** No parameters: the reason is in the shop's console. */
export const SHOP_SUSPENDED_EMAIL = 'pharmacy_shop_suspended';
export const SHOP_REINSTATED_EMAIL = 'pharmacy_shop_reinstated';

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * What the Doqto team does with pharmacies beyond the application review (PH-23): see them with
 * their licence details and products, and take a product off the site with a reason. Every
 * change is written to the audit log with who did it.
 */
@Injectable()
export class PharmacyAdminService {
  private readonly logger = new Logger(PharmacyAdminService.name);

  constructor(
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(Organization.name) private readonly organizations: Model<Organization>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCommissionHistory.name)
    private readonly commissions: Model<PharmacyCommissionHistory>,
    private readonly audit: AuditService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  // ---- Reads -------------------------------------------------------------------------------

  async list(rawStatus?: string, viewer?: PlatformUser): Promise<AdminPharmacyList> {
    const filter: FilterQuery<Unit> = { kind: 'pharmacy', status: { $ne: 'draft' } };
    if (rawStatus !== undefined) {
      if (!(UNIT_STATUSES as readonly string[]).includes(rawStatus)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Some fields are invalid',
          {
            issues: [{ path: 'status', message: 'Unknown status' }],
          },
        );
      }
      filter.status = rawStatus as UnitStatus;
    }
    // A person limited to some zones or shops only lists those shops.
    const visible = await this.visibleUnits(viewer);
    if (visible) filter._id = { $in: visible };
    const units = await this.units
      .find(filter)
      .sort({ submittedAt: -1, createdAt: -1 })
      .limit(200)
      .exec();
    return { items: await this.summaries(units) };
  }

  async detail(unitId: string, viewer?: PlatformUser): Promise<AdminPharmacyDetail> {
    const unit = await this.unit(unitId, viewer);
    const [summary] = await this.summaries([unit]);
    const shop = await this.shops.findOne({ unitId: unit._id }).exec();
    const p = unit.profile ?? {};
    return {
      ...summary!,
      addressLine: shop?.addressLine ?? text(p.address),
      pincode: shop ? text(shop.pincode) : null,
      state: shop ? text(shop.state) : null,
      gstNumber: shop?.gstNumber ?? text(p.gstNumber),
      licenceDocumentUrl: shop?.licence.documentUrl ?? null,
      pharmacistName: text(p.pharmacistName),
      pharmacistRegistrationNumber: text(p.pharmacistRegistrationNumber),
      licenceValidUntil: text(p.drugLicenceValidUntil),
      commissionPercent: shop?.commissionPercent ?? 0,
      suspension: shop?.suspendedAt
        ? { at: shop.suspendedAt.toISOString(), reason: shop.suspendedReason ?? '' }
        : null,
    };
  }

  async productPage(
    unitId: string,
    raw: unknown,
    viewer?: PlatformUser,
  ): Promise<AdminPharmacyProductPage> {
    const q = zodCheck(AdminPharmacyProductsQuerySchema, raw);
    const unit = await this.unit(unitId, viewer);
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<PharmacyProduct> = { unitId: unit._id };
    if (q.hidden) filter.adminHiddenAt = { $exists: true };
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ name: rx }, { brand: rx }, { generic: rx }];
    }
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
    const names = await this.adminNames(rows);
    return {
      items: rows.map((p) => toAdminProduct(p, names)),
      nextCursor: offset + rows.length < total ? encodeOffset(offset + rows.length) : null,
      total,
    };
  }

  // ---- Takedown ----------------------------------------------------------------------------

  async hide(
    admin: PlatformUser,
    unitId: string,
    productId: string,
    body: unknown,
  ): Promise<AdminPharmacyProduct> {
    const { reason } = zodCheck(HidePharmacyProductRequestSchema, body);
    const unit = await this.unit(unitId, admin);
    const product = await this.product(unit, productId);
    const now = new Date();
    const saved = await this.products
      .findOneAndUpdate(
        { _id: product._id, unitId: unit._id },
        {
          $set: {
            active: false,
            adminHiddenAt: now,
            adminHiddenReason: reason,
            adminHiddenBy: new Types.ObjectId(admin.id),
            // Hiding again keeps what it was before the first takedown.
            adminHiddenPrevActive: product.adminHiddenAt
              ? (product.adminHiddenPrevActive ?? true)
              : product.active,
          },
        },
        { new: true },
      )
      .exec();
    if (!saved) throw AppException.notFound('Product not found');
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.product_hide',
      entity: 'pharmacyProduct',
      entityId: saved._id,
      before: { active: product.active, hidden: product.adminHiddenAt !== undefined },
      after: { active: false, hidden: true, unitId, reason },
    });
    await this.tellShop(unit);
    return toAdminProduct(saved, await this.adminNames([saved]));
  }

  async restore(
    admin: PlatformUser,
    unitId: string,
    productId: string,
  ): Promise<AdminPharmacyProduct> {
    const unit = await this.unit(unitId, admin);
    const product = await this.product(unit, productId);
    if (!product.adminHiddenAt) return toAdminProduct(product, new Map());
    const saved = await this.products
      .findOneAndUpdate(
        { _id: product._id, unitId: unit._id },
        {
          $set: { active: product.adminHiddenPrevActive ?? true },
          $unset: {
            adminHiddenAt: '',
            adminHiddenReason: '',
            adminHiddenBy: '',
            adminHiddenPrevActive: '',
          },
        },
        { new: true },
      )
      .exec();
    if (!saved) throw AppException.notFound('Product not found');
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.product_restore',
      entity: 'pharmacyProduct',
      entityId: saved._id,
      before: { active: false, hidden: true },
      after: { active: saved.active, hidden: false, unitId },
    });
    return toAdminProduct(saved, new Map());
  }

  // ---- Commission and suspension (PH-64) -----------------------------------------------------

  async commissionHistory(unitId: string, viewer?: PlatformUser): Promise<CommissionHistoryDto> {
    const unit = await this.unit(unitId, viewer);
    const shop = await this.shops.findOne({ unitId: unit._id }).exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');
    const rows = await this.commissions
      .find({ unitId: unit._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .exec();
    const ids = [...new Set(rows.flatMap((r) => (r.changedBy ? [r.changedBy.toHexString()] : [])))];
    const accounts = ids.length
      ? await this.accounts
          .find({ _id: { $in: ids } }, { name: 1 })
          .lean()
          .exec()
      : [];
    const names = new Map(accounts.map((a) => [a._id.toHexString(), a.name]));
    return {
      percent: shop.commissionPercent,
      items: rows.map((r) => ({
        id: r._id.toHexString(),
        percent: r.percent,
        previousPercent: r.previousPercent,
        at: (r as unknown as { createdAt: Date }).createdAt.toISOString(),
        changedByName: r.changedBy ? (names.get(r.changedBy.toHexString()) ?? null) : null,
        note: r.note ?? null,
      })),
    };
  }

  /** Applies to orders delivered afterwards: the ledger snapshots the percent at delivery. */
  async setCommission(
    admin: PlatformUser,
    unitId: string,
    body: unknown,
  ): Promise<CommissionHistoryDto> {
    const { percent, note, reason } = zodCheck(SetPharmacyCommissionRequestSchema, body);
    const unit = await this.unit(unitId, admin);
    const shop = await this.shops.findOne({ unitId: unit._id }).exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');
    const previous = shop.commissionPercent;
    if (previous !== percent) {
      await this.shops
        .updateOne({ _id: shop._id }, { $set: { commissionPercent: percent } })
        .exec();
      await this.commissions.create({
        unitId: unit._id,
        percent,
        previousPercent: previous,
        changedBy: new Types.ObjectId(admin.id),
        note: note ?? reason,
      });
      await this.audit.record({
        actorUserId: admin.id,
        action: 'pharmacy.commission_set',
        entity: 'pharmacyShop',
        entityId: shop._id,
        before: { percent: previous },
        after: { percent, unitId, reason, ...(note ? { note } : {}) },
      });
      await this.tellOwner(unit, COMMISSION_CHANGED_EMAIL, [String(percent)]);
    }
    return this.commissionHistory(unitId);
  }

  async suspend(admin: PlatformUser, unitId: string, body: unknown): Promise<AdminPharmacyDetail> {
    const { reason } = zodCheck(SuspendPharmacyRequestSchema, body);
    const unit = await this.unit(unitId, admin);
    const shop = await this.shops.findOne({ unitId: unit._id }).exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');
    const now = new Date();
    await this.shops
      .updateOne(
        { _id: shop._id },
        {
          $set: { isListed: false, suspendedAt: shop.suspendedAt ?? now, suspendedReason: reason },
        },
      )
      .exec();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.suspend',
      entity: 'pharmacyShop',
      entityId: shop._id,
      before: { suspended: shop.suspendedAt !== undefined },
      after: { suspended: true, unitId, reason },
    });
    if (!shop.suspendedAt) await this.tellOwner(unit, SHOP_SUSPENDED_EMAIL, []);
    return this.detail(unitId);
  }

  async reinstate(admin: PlatformUser, unitId: string): Promise<AdminPharmacyDetail> {
    const unit = await this.unit(unitId, admin);
    const shop = await this.shops.findOne({ unitId: unit._id }).exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');
    if (shop.suspendedAt) {
      await this.shops
        .updateOne(
          { _id: shop._id },
          {
            // Back on the site only if the application is still approved.
            $set: { isListed: unit.status === 'verified' },
            $unset: { suspendedAt: '', suspendedReason: '' },
          },
        )
        .exec();
      await this.audit.record({
        actorUserId: admin.id,
        action: 'pharmacy.reinstate',
        entity: 'pharmacyShop',
        entityId: shop._id,
        before: { suspended: true, reason: shop.suspendedReason },
        after: { suspended: false, unitId },
      });
      await this.tellOwner(unit, SHOP_REINSTATED_EMAIL, []);
    }
    return this.detail(unitId);
  }

  // ---- Helpers -----------------------------------------------------------------------------

  /** The shops this caller may see: `null` for all, else their unit ids. A limited caller is never widened. */
  private async visibleUnits(viewer?: PlatformUser): Promise<Types.ObjectId[] | null> {
    if (unrestricted(viewer)) return null;
    if (!this.scope) return [];
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return null;
    return ids.filter((id) => OBJECT_ID_REGEX.test(id)).map((id) => new Types.ObjectId(id));
  }

  /** A pharmacy the caller may see or change. Outside their shops it is the same 404 as a missing one. */
  private async unit(
    unitId: string,
    viewer?: PlatformUser,
  ): Promise<Unit & { _id: Types.ObjectId }> {
    if (!OBJECT_ID_REGEX.test(unitId)) throw AppException.notFound('Pharmacy not found');
    const unit = await this.units.findOne({ _id: unitId, kind: 'pharmacy' }).exec();
    if (!unit) throw AppException.notFound('Pharmacy not found');
    const visible = await this.visibleUnits(viewer);
    if (visible && !visible.some((id) => id.equals(unit._id))) {
      throw AppException.notFound('Pharmacy not found');
    }
    return unit;
  }

  private async product(
    unit: { _id: Types.ObjectId },
    productId: string,
  ): Promise<PharmacyProductDocument> {
    if (!OBJECT_ID_REGEX.test(productId)) throw AppException.notFound('Product not found');
    const p = await this.products.findOne({ _id: productId, unitId: unit._id }).exec();
    if (!p) throw AppException.notFound('Product not found');
    return p;
  }

  private async adminNames(rows: PharmacyProductDocument[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(rows.flatMap((p) => (p.adminHiddenBy ? [p.adminHiddenBy.toHexString()] : []))),
    ];
    if (ids.length === 0) return new Map();
    const accounts = await this.accounts
      .find({ _id: { $in: ids } }, { name: 1 })
      .lean()
      .exec();
    return new Map(accounts.map((a) => [a._id.toHexString(), a.name]));
  }

  /**
   * Tells the shop owner by email. The text is fixed and names no medicine (ADR 0011); the
   * reason is in the shop's console. A failed email never undoes the takedown.
   */
  private async tellShop(unit: { organizationId: Types.ObjectId }): Promise<void> {
    await this.tellOwner(unit, PRODUCT_HIDDEN_EMAIL, []);
  }

  private async tellOwner(
    unit: { organizationId: Types.ObjectId },
    templateKey: string,
    params: string[],
  ): Promise<void> {
    try {
      const org = await this.organizations.findById(unit.organizationId).exec();
      const owner = org
        ? await this.accounts.findById(org.ownerAccountId, { email: 1 }).lean().exec()
        : null;
      if (!owner?.email) return;
      await this.email.send({
        to: owner.email,
        templateKey,
        language: 'en',
        params,
      });
    } catch {
      this.logger.warn('Could not email a pharmacy owner');
    }
  }

  private async summaries(
    units: (Unit & { _id: Types.ObjectId })[],
  ): Promise<AdminPharmacySummary[]> {
    if (units.length === 0) return [];
    const ids = units.map((u) => u._id);
    const [shops, counts] = await Promise.all([
      this.shops.find({ unitId: { $in: ids } }).exec(),
      this.products
        .aggregate<{ _id: Types.ObjectId; n: number; hidden: number }>([
          { $match: { unitId: { $in: ids } } },
          {
            $group: {
              _id: '$unitId',
              n: { $sum: 1 },
              hidden: { $sum: { $cond: [{ $ifNull: ['$adminHiddenAt', false] }, 1, 0] } },
            },
          },
        ])
        .exec(),
    ]);
    const shopBy = new Map<string, PharmacyShopDocument>(
      shops.map((s) => [s.unitId.toHexString(), s]),
    );
    const countBy = new Map(counts.map((c) => [c._id.toHexString(), c]));
    return units.map((u) => {
      const shop = shopBy.get(u._id.toHexString());
      const c = countBy.get(u._id.toHexString());
      const p = u.profile ?? {};
      return {
        unitId: u._id.toHexString(),
        name: shop?.name ?? u.name,
        city: shop?.city ?? text(p.city),
        status: u.status,
        listed: shop?.isListed === true,
        slug: shop?.slug ?? null,
        licenceNumber: shop?.licence.number ?? text(p.drugLicenceNumber),
        productCount: c?.n ?? 0,
        hiddenCount: c?.hidden ?? 0,
        suspended: shop?.suspendedAt !== undefined,
      };
    });
  }
}

function toAdminProduct(
  p: PharmacyProductDocument,
  names: Map<string, string>,
): AdminPharmacyProduct {
  const hidden = p.adminHiddenAt !== undefined && p.adminHiddenReason !== undefined;
  return {
    id: p._id.toHexString(),
    name: p.name,
    brand: p.brand ?? null,
    generic: p.generic ?? null,
    form: p.form,
    mrpPaise: p.mrpPaise,
    pricePaise: p.pricePaise,
    prescriptionRequired: p.prescriptionRequired,
    stockStatus: stockStatusOf(p.stock, p.lowStockAt),
    visible: p.active && !hidden,
    hidden: hidden
      ? {
          reason: p.adminHiddenReason!,
          at: p.adminHiddenAt!.toISOString(),
          byName: p.adminHiddenBy ? (names.get(p.adminHiddenBy.toHexString()) ?? null) : null,
        }
      : null,
  };
}
