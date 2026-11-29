import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { AppConfig } from '../config/app-config.service';
import { Organization, Unit } from '../console-auth/organization.schema';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';
import { seedPharmacy } from './pharmacy-seed';
import { PharmacyCategory, PharmacyProduct, PharmacyShop, StockMovement } from './pharmacy.schema';

/**
 * Demo only: fills the signed-in owner's pharmacy with the demo categories and products (with
 * stock) and makes the shop ready to order from (open, with hours and a delivery area). Safe to
 * repeat: what exists is kept. Refused outside demo mode.
 */
@Injectable()
export class PharmacyDevSeedService {
  constructor(
    private readonly config: AppConfig,
    private readonly workspaces: WorkspacesService,
    @InjectModel(Organization.name) private readonly organizations: Model<Organization>,
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(StockMovement.name) private readonly movements: Model<StockMovement>,
  ) {}

  async seedStock(
    accountId: string,
    unitId: string,
  ): Promise<{ categories: number; products: number }> {
    if (!this.config.isDemo) throw AppException.notFound('Not found');
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.shopWrite);
    const result = await seedPharmacy(
      {
        organizations: this.organizations,
        units: this.units,
        shops: this.shops,
        categories: this.categories,
        products: this.products,
        movements: this.movements,
      },
      { mode: this.config.get('PROVIDER_MODE'), unitId },
    );
    await this.makeOrderable(new Types.ObjectId(unitId));
    return { categories: result.categories, products: result.products };
  }

  /** Fills only what is empty, so an owner's own settings are never overwritten. */
  private async makeOrderable(unitId: Types.ObjectId): Promise<void> {
    const shop = await this.shops.findOne({ unitId }).exec();
    if (!shop) return;
    const pincode = /^[1-9]\d{5}$/.test(shop.pincode) ? shop.pincode : '243001';
    const set: Record<string, unknown> = { isOpen: true, isListed: true };
    if (!shop.pincode) set.pincode = pincode;
    if (!shop.state) set.state = 'Uttar Pradesh';
    if (shop.hours.length === 0) {
      set.hours = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '08:00', end: '22:00' }));
    }
    const area = shop.delivery.area;
    if (area.type === 'pincodes' && area.pincodes.length === 0) {
      set['delivery.area'] = { type: 'pincodes', pincodes: [pincode] };
    }
    if (!shop.delivery.enabled) set['delivery.enabled'] = true;
    await this.shops.updateOne({ _id: shop._id }, { $set: set }).exec();
  }
}
