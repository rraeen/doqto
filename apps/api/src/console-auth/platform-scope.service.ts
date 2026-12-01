import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PharmacyShop } from '../pharmacy/pharmacy.schema';
import { Zone } from '../zones/zone.schema';
import { unrestricted, type ScopeView, type ScopedUser, type ZoneArea } from './platform-scope';

/** Loads the zones and shops a team member may see. */
@Injectable()
export class PlatformScopeService {
  constructor(
    @InjectModel(Zone.name) private readonly zones: Model<Zone>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
  ) {}

  async areas(user?: ScopedUser | null): Promise<ZoneArea[]> {
    if (unrestricted(user)) return [];
    const ids = (user!.scope!.zoneIds ?? []).filter((id) => Types.ObjectId.isValid(id));
    if (ids.length === 0) return [];
    const rows = await this.zones
      .find({ _id: { $in: ids } })
      .select('city pincodes')
      .lean()
      .exec();
    return rows.map((z) => ({ id: String(z._id), city: z.city, pincodes: z.pincodes ?? [] }));
  }

  /**
   * Shop unit ids inside the person's zones, plus any shop named on the scope.
   * `'all'` when the person is not limited.
   */
  async visibleUnitIds(user?: ScopedUser | null): Promise<'all' | string[]> {
    if (unrestricted(user)) return 'all';
    const scope: ScopeView = user!.scope!;
    if (scope.zoneIds.length === 0 && scope.shopUnitIds.length === 0) return [];
    const areas = await this.areas(user);
    const pins = [...new Set(areas.flatMap((a) => [...a.pincodes]))];
    const or: Record<string, unknown>[] = [];
    if (pins.length > 0) or.push({ pincode: { $in: pins } });
    if (scope.zoneIds.length > 0) or.push({ zoneId: { $in: [...scope.zoneIds] } });
    const shopIds = scope.shopUnitIds.filter((id) => Types.ObjectId.isValid(id));
    if (shopIds.length > 0) or.push({ unitId: { $in: shopIds.map((id) => new Types.ObjectId(id)) } });
    if (or.length === 0) return [];
    const shops = await this.shops
      .find({ $or: or })
      .select('unitId')
      .lean()
      .exec();
    return [...new Set(shops.map((s) => String(s.unitId)))];
  }
}
