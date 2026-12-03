import type { DoctorPlaces } from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { Doctor } from '../doctors/doctor.schema';
import { Facility } from '../facilities/facility.schema';
import { AffiliationDoc } from './affiliation.schema';
import { WorkspacesService } from './workspaces.service';

/**
 * Listed, or suspended by Doqto (AD-02): a doctor still runs the bookings already made at a
 * suspended place; new ones are refused where they are made.
 */
const REACHABLE = { $or: [{ isListed: true }, { adminSuspendedAt: { $ne: null } }] };

/**
 * The places a doctor works at: their own practice, and the Hospitals / Clinics they have an active
 * link with (ADR 0009). Schedule and queue routes use it to turn an optional `placeId` into a place
 * the doctor really works at; anything else looks like it does not exist.
 */
@Injectable()
export class DoctorPlacesService {
  constructor(
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    private readonly workspaces: WorkspacesService,
  ) {}

  /**
   * The place to work on: the one named, or the doctor's own when none is named. A named place
   * must be the doctor's own or one of an active link whose clinic is listed.
   */
  async resolve(
    doctorId: Types.ObjectId,
    ownClinicId: Types.ObjectId,
    placeId?: string,
  ): Promise<Types.ObjectId> {
    if (!placeId || ownClinicId.equals(placeId)) return ownClinicId;
    if (!isValidObjectId(placeId)) throw AppException.notFound('Place not found');
    const pid = new Types.ObjectId(placeId);
    const link = await this.affiliations
      .exists({ doctorId, placeId: pid, status: 'active' })
      .exec();
    const listed = link && (await this.facilities.exists({ placeIds: pid, ...REACHABLE }).exec());
    if (!listed) throw AppException.notFound('Place not found');
    return pid;
  }

  /** For the console: the doctor service's own place first, then the clinics they work at. */
  async list(accountId: string, unitId: string): Promise<DoctorPlaces> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'doctor') throw AppException.notFound('This service has no places');
    if (ws.status !== 'verified') {
      throw AppException.forbidden('Places open once Doqto approves your application');
    }
    const uid = new Types.ObjectId(unitId);
    const doctor = await this.doctors.findOne({ unitId: uid }, { _id: 1 }).lean().exec();
    const own = await this.clinics.findOne({ unitId: uid }).lean().exec();
    if (!doctor || !own) throw AppException.notFound('Your listing is not ready yet');
    const links = await this.affiliations
      .find({ doctorId: doctor._id, status: 'active' })
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    const facilities = links.length
      ? await this.facilities
          .find({ placeIds: { $in: links.map((l) => l.placeId) }, ...REACHABLE })
          .lean()
          .exec()
      : [];
    const items: DoctorPlaces['items'] = [
      {
        id: String(own._id),
        name: own.name,
        addressLine: [own.address.line1, own.address.area].filter(Boolean).join(', '),
        own: true,
        facilityName: null,
      },
    ];
    for (const l of links) {
      const f = facilities.find((x) => x.placeIds.some((p) => p.equals(l.placeId)));
      if (!f) continue;
      items.push({
        id: String(l.placeId),
        name: f.name,
        addressLine: [f.addressLine, f.area].filter(Boolean).join(', '),
        own: false,
        facilityName: f.name,
      });
    }
    return { items };
  }
}
