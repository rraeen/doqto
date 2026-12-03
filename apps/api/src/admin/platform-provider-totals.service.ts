import {
  PlatformProviderTotalsSchema,
  type PlatformProviderCounts,
  type PlatformProviderTotals,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Unit } from '../console-auth/organization.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { cityFrom, matchesArea, pinFrom, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Facility } from '../facilities/facility.schema';
import { Lab } from '../labs/lab.schema';
import { PharmacyShop } from '../pharmacy/pharmacy.schema';
import { PlatformDoctorsService } from './platform-doctors.service';

interface UnitRow {
  _id: Types.ObjectId;
  kind: string;
  status: string;
  profile?: Record<string, unknown>;
}

interface LabRow {
  unitId: Types.ObjectId;
  city?: string;
  address?: string;
  adminHiddenAt?: Date;
}

/**
 * The provider counts of the dashboard (AD-07). Numbers only. Doctors are counted as the doctors
 * list counts them. Hospitals / clinics, labs and pharmacies are their services that were sent in
 * (not drafts); a lab hidden, or a hospital / clinic or shop suspended by
 * the team, counts as suspended. A person limited
 * to zones gets the zone rule of each kind's own list (ZN-03).
 */
@Injectable()
export class PlatformProviderTotalsService {
  constructor(
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly scope: PlatformScopeService,
    private readonly doctors: PlatformDoctorsService,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
  ) {}

  async read(user: PlatformUser): Promise<PlatformProviderTotals> {
    const [total, pending, verified, suspended, units] = await Promise.all([
      this.doctors.count(user, undefined),
      this.doctors.count(user, 'pending'),
      this.doctors.count(user, 'verified'),
      this.doctors.count(user, 'suspended'),
      this.units
        .find({ kind: { $in: ['facility', 'lab', 'pharmacy'] }, status: { $ne: 'draft' } })
        .select('kind status profile')
        .lean()
        .exec() as unknown as Promise<UnitRow[]>,
    ]);
    const ids = (kind: string) => units.filter((u) => u.kind === kind).map((u) => u._id);
    const [labs, shops, shut] = await Promise.all([
      this.labs
        .find({ unitId: { $in: ids('lab') } })
        .select('unitId city address adminHiddenAt')
        .lean()
        .exec() as unknown as Promise<LabRow[]>,
      this.shops
        .find({ unitId: { $in: ids('pharmacy') } })
        .select('unitId suspendedAt')
        .lean()
        .exec(),
      this.facilities
        .find({ unitId: { $in: ids('facility') }, adminSuspendedAt: { $ne: null } })
        .select('unitId')
        .lean()
        .exec(),
    ]);
    const labByUnit = new Map(labs.map((l) => [String(l.unitId), l]));
    const stopped = new Set([
      ...labs.filter((l) => l.adminHiddenAt).map((l) => String(l.unitId)),
      ...shops.filter((s) => s.suspendedAt).map((s) => String(s.unitId)),
      ...shut.map((f) => String(f.unitId)),
    ]);
    const visible = await this.inZones(user, units, labByUnit);
    const count = (kind: string): PlatformProviderCounts => {
      const statuses = visible
        .filter((u) => u.kind === kind)
        .map((u) => (stopped.has(String(u._id)) ? 'suspended' : u.status));
      const of = (status: string) => statuses.filter((s) => s === status).length;
      return {
        total: statuses.length,
        pending: of('pending'),
        verified: of('verified'),
        suspended: of('suspended'),
      };
    };
    return PlatformProviderTotalsSchema.parse({
      doctors: { total, pending, verified, suspended },
      clinics: count('facility'),
      labs: count('lab'),
      pharmacies: count('pharmacy'),
    });
  }

  /** Pharmacies by their shop; a lab by its listing once it has one; the rest by the application. */
  private async inZones(
    user: PlatformUser,
    units: UnitRow[],
    labByUnit: Map<string, LabRow>,
  ): Promise<UnitRow[]> {
    if (unrestricted(user)) return units;
    const [areas, shopUnits] = await Promise.all([
      this.scope.areas(user),
      this.scope.visibleUnitIds(user),
    ]);
    const shopIds = shopUnits === 'all' ? null : new Set(shopUnits);
    return units.filter((u) => {
      const unitId = String(u._id);
      if (u.kind === 'pharmacy') return !shopIds || shopIds.has(unitId);
      const lab = u.kind === 'lab' ? labByUnit.get(unitId) : undefined;
      return matchesArea(
        user,
        lab
          ? { unitId, city: lab.city, pincode: pinFrom({ address: lab.address }) }
          : { unitId, city: cityFrom(u.profile), pincode: pinFrom(u.profile) },
        areas,
      );
    });
  }
}
