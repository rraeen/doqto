import {
  AssignShopZoneRequestSchema,
  CreateZoneRequestSchema,
  UpdateZoneRequestSchema,
  type UnassignedShopList,
  type Zone as ZoneDto,
  type ZoneList,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import { PharmacyOrder } from '../pharmacy/pharmacy-order.schema';
import { PharmacyShop } from '../pharmacy/pharmacy.schema';
import { Zone, type ZoneDocument } from './zone.schema';

/** Finished pharmacy orders. Everything else is still open for the zone count. */
const CLOSED_ORDERS = ['rejected', 'delivered', 'cancelled', 'expired', 'picked_up'] as const;

/** Zones: named groups of PIN codes the Doqto team manages (ZN-01). */
@Injectable()
export class ZonesService {
  constructor(
    @InjectModel(Zone.name) private readonly zones: Model<Zone>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly audit: AuditService,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
  ) {}

  async list(): Promise<ZoneList> {
    const zones = await this.zones.find().sort({ nameKey: 1 }).exec();
    const items = await Promise.all(zones.map((z) => this.present(z)));
    return { items };
  }

  async create(admin: { id: string }, raw: unknown): Promise<ZoneDto> {
    const input = zodCheck(CreateZoneRequestSchema, raw);
    await this.assertFree(input.name, input.pincodes);
    const zone = await this.zones
      .create({ ...input, nameKey: input.name.toLowerCase() })
      .catch(rethrowDuplicate);
    await this.audit.record({
      actorUserId: admin.id,
      action: 'zone.create',
      entity: 'zones',
      entityId: zone._id,
      after: { name: zone.name, city: zone.city, pincodes: zone.pincodes, active: zone.active },
    });
    return this.present(zone);
  }

  async update(admin: { id: string }, id: string, raw: unknown): Promise<ZoneDto> {
    const input = zodCheck(UpdateZoneRequestSchema, raw);
    const zone = await this.find(id);
    await this.assertFree(input.name, input.pincodes, zone._id);
    const before = {
      name: zone.name,
      city: zone.city,
      pincodes: zone.pincodes,
      active: zone.active,
    };
    zone.set({ ...input, nameKey: input.name.toLowerCase() });
    await zone.save().catch(rethrowDuplicate);
    await this.audit.record({
      actorUserId: admin.id,
      action: 'zone.update',
      entity: 'zones',
      entityId: zone._id,
      before,
      after: { name: zone.name, city: zone.city, pincodes: zone.pincodes, active: zone.active },
    });
    return this.present(zone);
  }

  /** Shops with no zone. The route is `zones.manage`, so only a super admin can open it (ZN-02). */
  async unassigned(): Promise<UnassignedShopList> {
    const rows = await this.shops
      .find({ $or: [{ zoneId: null }, { zoneId: '' }, { zoneId: { $exists: false } }] })
      .select('unitId name pincode')
      .limit(200)
      .lean()
      .exec();
    return {
      items: rows.map((r) => ({
        unitId: String(r.unitId),
        name: r.name,
        pincode: r.pincode ?? '',
      })),
    };
  }

  /** A super admin sets the shop's zone, or clears it so the PIN code decides again. */
  async assignShop(
    admin: { id: string },
    unitId: string,
    raw: unknown,
  ): Promise<{ unitId: string; zoneId: string | null }> {
    const body = zodCheck(AssignShopZoneRequestSchema, raw);
    if (!Types.ObjectId.isValid(unitId)) throw AppException.notFound('Shop not found');
    if (body.zoneId !== null) {
      if (!Types.ObjectId.isValid(body.zoneId) || !(await this.zones.exists({ _id: body.zoneId })))
        throw AppException.notFound('Zone not found');
    }
    const shop = await this.shops.findOne({ unitId: new Types.ObjectId(unitId) }).exec();
    if (!shop) throw AppException.notFound('Shop not found');
    const before = shop.zoneId ?? null;
    shop.zoneId = body.zoneId;
    shop.zoneLocked = body.zoneId !== null;
    await shop.save();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'zone.assign_shop',
      entity: 'pharmacyShops',
      entityId: shop._id,
      before: { zoneId: before },
      after: { zoneId: body.zoneId },
    });
    return { unitId, zoneId: body.zoneId };
  }

  async remove(admin: { id: string }, id: string): Promise<{ deleted: true }> {
    const zone = await this.find(id);
    const { shopCount, peopleCount } = await this.counts(zone);
    if (shopCount > 0 || peopleCount > 0) {
      const parts: string[] = [];
      if (shopCount > 0)
        parts.push(`${shopCount} pharmacy shop${shopCount === 1 ? '' : 's'}`);
      if (peopleCount > 0) parts.push(`${peopleCount} ${peopleCount === 1 ? 'person' : 'people'}`);
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        `This zone is still in use by ${parts.join(' and ')}`,
        { shopCount, peopleCount },
      );
    }
    await zone.deleteOne();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'zone.delete',
      entity: 'zones',
      entityId: zone._id,
      before: { name: zone.name, city: zone.city, pincodes: zone.pincodes },
    });
    return { deleted: true };
  }

  private async find(id: string): Promise<ZoneDocument> {
    const zone = Types.ObjectId.isValid(id) ? await this.zones.findById(id).exec() : null;
    if (!zone) throw AppException.notFound('Zone not found');
    return zone;
  }

  /** The name must be unused and no PIN code may already belong to another zone. */
  private async assertFree(name: string, pincodes: string[], selfId?: Types.ObjectId) {
    const others = selfId ? { _id: { $ne: selfId } } : {};
    const sameName = await this.zones.exists({ ...others, nameKey: name.toLowerCase() });
    if (sameName)
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'A zone with this name already exists',
      );
    const clash = await this.zones.findOne({ ...others, pincodes: { $in: pincodes } }).exec();
    if (clash) {
      const taken = pincodes.filter((p) => clash.pincodes.includes(p));
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        `PIN code ${taken[0]} already belongs to the zone "${clash.name}"`,
        { zone: clash.name, pincodes: taken },
      );
    }
  }

  private async counts(z: ZoneDocument): Promise<{
    shopCount: number;
    peopleCount: number;
    openOrderCount: number;
  }> {
    const [shopCount, peopleCount, openOrderCount] = await Promise.all([
      this.shops.countDocuments({ pincode: { $in: z.pincodes } }).exec(),
      this.accounts
        .countDocuments({ status: 'active', 'platformScope.zoneIds': z._id.toHexString() })
        .exec(),
      this.openOrders(z.pincodes),
    ]);
    return { shopCount, peopleCount, openOrderCount };
  }

  private async openOrders(pincodes: string[]): Promise<number> {
    if (pincodes.length === 0) return 0;
    const shops = await this.shops
      .find({ pincode: { $in: pincodes } })
      .select('unitId')
      .lean()
      .exec();
    const unitIds = shops.map((s) => s.unitId);
    return this.orders
      .countDocuments({
        status: { $nin: [...CLOSED_ORDERS] },
        $or: [
          { 'address.pincode': { $in: pincodes } },
          ...(unitIds.length > 0 ? [{ unitId: { $in: unitIds } }] : []),
        ],
      })
      .exec();
  }

  private async present(z: ZoneDocument): Promise<ZoneDto> {
    const counts = await this.counts(z);
    return {
      id: z._id.toHexString(),
      name: z.name,
      city: z.city,
      pincodes: z.pincodes,
      active: z.active,
      ...counts,
      createdAt: z.createdAt.toISOString(),
      updatedAt: z.updatedAt.toISOString(),
    };
  }
}

function rethrowDuplicate(err: unknown): never {
  if ((err as { code?: number }).code === 11000)
    throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'A zone with this name already exists');
  throw err;
}
