import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Clinic } from '../clinics/clinic.schema';
import { Doctor } from '../doctors/doctor.schema';
import { computeIsListed } from '../doctors/listing';
import { Facility } from '../facilities/facility.schema';
import { AffiliationDoc } from './affiliation.schema';

/**
 * Keeps what patients see in step with the links (ADR 0009): public listings are derived, never
 * edited by hand. A doctor's places are their own place plus the places of active links whose
 * Hospital / Clinic is listed; a place's doctors are the listed doctors with an active link.
 * Run after every change to a link, a doctor's listing or a Hospital / Clinic's listing.
 */
@Injectable()
export class AffiliationSyncService {
  private readonly logger = new Logger(AffiliationSyncService.name);

  constructor(
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
  ) {}

  /** The doctor's places: their own first, then the places of active links that are listed. */
  async syncDoctor(doctorId: Types.ObjectId): Promise<void> {
    const doctor = await this.doctors.findById(doctorId).exec();
    if (!doctor) return;
    const own = doctor.unitId
      ? await this.clinics.findOne({ unitId: doctor.unitId }, { _id: 1 }).lean().exec()
      : null;
    const links = await this.affiliations
      .find({ doctorId, status: 'active' }, { placeId: 1 })
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    const visible = links.length
      ? await this.facilities
          .find({ placeIds: { $in: links.map((l) => l.placeId) }, isListed: true }, { placeIds: 1 })
          .lean()
          .exec()
      : [];
    const bookable = new Set(visible.flatMap((f) => f.placeIds.map(String)));
    const wanted: Types.ObjectId[] = [
      ...(own ? [own._id as Types.ObjectId] : []),
      ...links.map((l) => l.placeId).filter((id) => bookable.has(String(id))),
    ];
    // Doctors made by the older flow keep whatever places they have when no own place is known.
    const next = own || wanted.length > 0 ? wanted : doctor.clinicIds;
    const same =
      next.length === doctor.clinicIds.length &&
      next.every((id, i) => String(id) === String(doctor.clinicIds[i]));
    if (!same) doctor.clinicIds = next;
    const listed = computeIsListed(doctor);
    if (doctor.isListed !== listed) doctor.isListed = listed;
    if (!same || doctor.isModified('isListed')) await doctor.save();

    // The doctor's places hold the doctor back, both ways.
    await this.syncPlaces(links.map((l) => l.placeId));
  }

  /** The listed doctors with an active link are the doctors of the place. */
  async syncPlace(placeId: Types.ObjectId): Promise<void> {
    const links = await this.affiliations
      .find({ placeId, status: 'active' }, { doctorId: 1 })
      .lean()
      .exec();
    const listed = links.length
      ? await this.doctors
          .find({ _id: { $in: links.map((l) => l.doctorId) }, isListed: true }, { _id: 1 })
          .lean()
          .exec()
      : [];
    await this.clinics
      .updateOne({ _id: placeId }, { $set: { doctorIds: listed.map((d) => d._id) } })
      .exec();
  }

  private async syncPlaces(placeIds: Types.ObjectId[]): Promise<void> {
    for (const id of new Set(placeIds.map(String))) await this.syncPlace(new Types.ObjectId(id));
  }

  /** A Hospital / Clinic was listed, unlisted or changed: every doctor linked to it is recomputed. */
  async syncFacility(facilityUnitId: Types.ObjectId): Promise<void> {
    const links = await this.affiliations
      .find({ facilityUnitId, status: 'active' }, { doctorId: 1, placeId: 1 })
      .lean()
      .exec();
    for (const id of new Set(links.map((l) => String(l.doctorId)))) {
      await this.syncDoctor(new Types.ObjectId(id));
    }
    await this.syncPlaces(links.map((l) => l.placeId));
    this.logger.log(
      `Recomputed ${links.length} link(s) of facility ${facilityUnitId.toHexString()}`,
    );
  }
}
