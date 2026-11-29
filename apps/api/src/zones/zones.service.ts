import {
  CreateZoneRequestSchema,
  UpdateZoneRequestSchema,
  type Zone as ZoneDto,
  type ZoneList,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { PharmacyShop } from '../pharmacy/pharmacy.schema';
import { Zone, type ZoneDocument } from './zone.schema';

/** Zones: named groups of PIN codes the Doqto team manages (ZN-01). */
@Injectable()
export class ZonesService {
  constructor(
    @InjectModel(Zone.name) private readonly zones: Model<Zone>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<ZoneList> {
    const zones = await this.zones.find().sort({ nameKey: 1 }).exec();
    const items = await Promise.all(
      zones.map(async (z) => this.present(z, await this.shopCount(z.pincodes))),
    );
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
    return this.present(zone, await this.shopCount(zone.pincodes));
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
    return this.present(zone, await this.shopCount(zone.pincodes));
  }

  async remove(admin: { id: string }, id: string): Promise<{ deleted: true }> {
    const zone = await this.find(id);
    const shopCount = await this.shopCount(zone.pincodes);
    if (shopCount > 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        `This zone is still in use by ${shopCount} pharmacy shop${shopCount === 1 ? '' : 's'}`,
        { shopCount },
      );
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

  private shopCount(pincodes: string[]): Promise<number> {
    return this.shops.countDocuments({ pincode: { $in: pincodes } }).exec();
  }

  private present(z: ZoneDocument, shopCount: number): ZoneDto {
    return {
      id: z._id.toHexString(),
      name: z.name,
      city: z.city,
      pincodes: z.pincodes,
      active: z.active,
      shopCount,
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
