import {
  CreatePharmacyCategoryRequestSchema,
  PHARMACY_CATEGORIES_MAX,
  ReorderPharmacyCategoriesRequestSchema,
  UpdatePharmacyCategoryRequestSchema,
  type PharmacyCategory as PharmacyCategoryDto,
  type PharmacyCategoryList,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import {
  PharmacyCategory,
  PharmacyProduct,
  type PharmacyCategoryDocument,
} from './pharmacy.schema';
import { categorySlug } from './pharmacy-publishing.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';

const conflict = (message: string, details?: Record<string, unknown>) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, details);

function toDto(c: PharmacyCategoryDocument, productCount: number): PharmacyCategoryDto {
  return {
    id: c._id.toHexString(),
    name: c.name,
    slug: c.slug,
    order: c.order,
    active: c.active,
    productCount,
  };
}

/** A slug from the name; a name with no Latin letters or digits gets a short random one. */
const slugFor = (name: string): string =>
  categorySlug(name) || 'category-' + randomBytes(3).toString('hex');

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The shop's product categories (PH-14): list, add, rename or hide, reorder and delete. Names are
 * unique inside a shop (and so are slugs), a shop has at most `PHARMACY_CATEGORIES_MAX`, and a
 * category that still has products cannot be deleted. The default categories are made when the
 * shop is published (PH-12), not here.
 */
@Injectable()
export class PharmacyCategoriesService {
  constructor(
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    private readonly workspaces: WorkspacesService,
  ) {}

  private async all(unitId: string): Promise<PharmacyCategoryDocument[]> {
    const rows = await this.categories.find({ unitId: new Types.ObjectId(unitId) }).exec();
    return rows.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  /** Products per category, hidden ones included (they still block a delete). */
  private async counts(unitId: string): Promise<Map<string, number>> {
    const rows = await this.products
      .aggregate<{ _id: Types.ObjectId | null; n: number }>([
        { $match: { unitId: new Types.ObjectId(unitId), categoryId: { $ne: null } } },
        { $group: { _id: '$categoryId', n: { $sum: 1 } } },
      ])
      .exec();
    return new Map(rows.flatMap((r) => (r._id ? [[r._id.toHexString(), r.n] as const] : [])));
  }

  private async list(unitId: string): Promise<PharmacyCategoryList> {
    const [rows, counts] = await Promise.all([this.all(unitId), this.counts(unitId)]);
    return { items: rows.map((c) => toDto(c, counts.get(c._id.toHexString()) ?? 0)) };
  }

  async listFor(accountId: string, unitId: string): Promise<PharmacyCategoryList> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.categoriesRead);
    return this.list(unitId);
  }

  async create(accountId: string, unitId: string, body: unknown): Promise<PharmacyCategoryDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.categoriesWrite);
    const input = zodCheck(CreatePharmacyCategoryRequestSchema, body);
    const rows = await this.all(unitId);
    if (rows.length >= PHARMACY_CATEGORIES_MAX) {
      throw conflict(`A shop can have up to ${PHARMACY_CATEGORIES_MAX} categories.`, {
        max: PHARMACY_CATEGORIES_MAX,
      });
    }
    const slug = slugFor(input.name);
    if (rows.some((c) => c.slug === slug || sameName(c.name, input.name))) {
      throw conflict('You already have a category with this name.');
    }
    try {
      const created = await this.categories.create({
        unitId: new Types.ObjectId(unitId),
        name: input.name,
        slug,
        order: rows.length === 0 ? 0 : Math.max(...rows.map((c) => c.order)) + 1,
        active: input.active ?? true,
      });
      return toDto(created, 0);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('You already have a category with this name.');
      }
      throw e;
    }
  }

  async reorder(accountId: string, unitId: string, body: unknown): Promise<PharmacyCategoryList> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.categoriesWrite);
    const { ids } = zodCheck(ReorderPharmacyCategoriesRequestSchema, body);
    const rows = await this.all(unitId);
    const have = new Set(rows.map((c) => c._id.toHexString()));
    if (ids.length !== have.size || !ids.every((id) => have.has(id))) {
      throw conflict('Send every category of your shop, once each. Refresh and try again.');
    }
    await this.categories.bulkWrite(
      ids.map((id, order) => ({
        updateOne: {
          filter: { _id: new Types.ObjectId(id), unitId: new Types.ObjectId(unitId) },
          update: { $set: { order } },
        },
      })),
    );
    return this.list(unitId);
  }

  private async find(unitId: string, categoryId: string): Promise<PharmacyCategoryDocument> {
    const found = isValidObjectId(categoryId)
      ? await this.categories
          .findOne({ _id: new Types.ObjectId(categoryId), unitId: new Types.ObjectId(unitId) })
          .exec()
      : null;
    if (!found) throw AppException.notFound('Category not found');
    return found;
  }

  async update(
    accountId: string,
    unitId: string,
    categoryId: string,
    body: unknown,
  ): Promise<PharmacyCategoryDto> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.categoriesWrite);
    const input = zodCheck(UpdatePharmacyCategoryRequestSchema, body);
    const category = await this.find(unitId, categoryId);
    const set: Partial<Pick<PharmacyCategory, 'name' | 'slug' | 'active'>> = {};
    if (input.active !== undefined) set.active = input.active;
    const newName = input.name;
    if (newName !== undefined && newName !== category.name) {
      const slug = slugFor(newName);
      const others = (await this.all(unitId)).filter((c) => !c._id.equals(category._id));
      if (others.some((c) => c.slug === slug || sameName(c.name, newName))) {
        throw conflict('You already have a category with this name.');
      }
      set.name = newName;
      set.slug = slug;
    }
    try {
      const saved = await this.categories
        .findOneAndUpdate(
          { _id: category._id, unitId: category.unitId },
          { $set: set },
          { new: true },
        )
        .exec();
      if (!saved) throw AppException.notFound('Category not found');
      const counts = await this.counts(unitId);
      return toDto(saved, counts.get(saved._id.toHexString()) ?? 0);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('You already have a category with this name.');
      }
      throw e;
    }
  }

  async remove(accountId: string, unitId: string, categoryId: string): Promise<void> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.categoriesWrite);
    const category = await this.find(unitId, categoryId);
    const productCount = await this.products
      .countDocuments({ unitId: category.unitId, categoryId: category._id })
      .exec();
    if (productCount > 0) {
      const noun = productCount === 1 ? 'product' : 'products';
      throw conflict(
        `This category still has ${productCount} ${noun}. Hide the category, or move the products to another one first.`,
        { productCount },
      );
    }
    await this.categories.deleteOne({ _id: category._id, unitId: category.unitId }).exec();
    // Close the gap so the order stays 0, 1, 2, ...
    const rest = await this.all(unitId);
    if (rest.length > 0) {
      await this.categories.bulkWrite(
        rest.map((c, order) => ({
          updateOne: { filter: { _id: c._id }, update: { $set: { order } } },
        })),
      );
    }
  }
}
