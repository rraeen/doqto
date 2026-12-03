import {
  BOOKING_FEE_MIN,
  CONSULT_FEE_MAX,
  checkUnitProfile,
  type FacilityType,
  type SpecialtyKey,
} from '@doqto/shared';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { AppConfig } from '../config/app-config.service';
import { Clinic } from '../clinics/clinic.schema';
import { Doctor } from '../doctors/doctor.schema';
import { Facility } from '../facilities/facility.schema';
import { Lab } from '../labs/lab.schema';
import { PharmacyPublishingService } from '../pharmacy/pharmacy-publishing.service';
import { AffiliationSyncService } from './affiliation-sync.service';
import { computeIsListed } from '../doctors/listing';
import { baseSlug, plainSlug, retryOnSlugConflict, uniqueSlug } from '../doctors/slug';
import type { UnitDocument } from './organization.schema';

const list = (v: unknown): string[] =>
  typeof v === 'string'
    ? v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * Puts an approved application on the patient site. A clinic or doctor application becomes a
 * `doctors` record (what search lists) and a `clinics` record (where they practise), linked back to
 * the unit by `unitId`. Approval again later updates those records; any other decision takes the
 * doctor off the list. A lab application becomes a `labs` record the same way, and a pharmacy a
 * `pharmacyShops` record with its default categories (`PharmacyPublishingService`).
 */
@Injectable()
export class UnitPublishingService {
  private readonly logger = new Logger(UnitPublishingService.name);

  constructor(
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    private readonly config: AppConfig,
    private readonly links: AffiliationSyncService,
    private readonly pharmacies: PharmacyPublishingService,
  ) {}

  /**
   * Whether this unit could be published as it stands. Called before approving, so an application
   * that lacks something the patient listing needs is sent back for changes instead of approved.
   */
  assertPublishable(unit: Pick<UnitDocument, 'kind' | 'profile'>): void {
    const res = checkUnitProfile(unit.kind, unit.profile ?? {});
    if (!res.ok) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'This application is missing details the patient listing needs. Ask for changes.',
        { issues: res.issues.map((i) => ({ path: i.path, message: i.message })) },
      );
    }
  }

  /** Brings the patient-facing records in step with the unit's status after a decision. */
  async sync(unit: UnitDocument, ownerAccountId: Types.ObjectId): Promise<void> {
    if (unit.kind === 'lab') {
      if (unit.status === 'verified') await this.publishLab(unit);
      else await this.unpublishLab(unit);
      return;
    }
    if (unit.kind === 'pharmacy') {
      if (unit.status === 'verified') await this.pharmacies.publish(unit, ownerAccountId);
      else await this.pharmacies.unpublish(unit);
      return;
    }
    if (unit.kind === 'facility') {
      if (unit.status === 'verified') await this.publishFacility(unit, ownerAccountId);
      else await this.unpublishFacility(unit);
      return;
    }
    if (unit.kind !== 'doctor') return;
    if (unit.status === 'verified') await this.publishClinic(unit, ownerAccountId);
    else await this.unpublish(unit);
  }

  private async publishClinic(unit: UnitDocument, ownerAccountId: Types.ObjectId): Promise<void> {
    const res = checkUnitProfile('doctor', unit.profile ?? {});
    if (!res.ok) throw new Error('Approved clinic application is incomplete');
    const p = res.profile as Record<string, string | number | undefined>;
    const name = String(p.displayName);
    const city = String(p.city);

    const clinic =
      (await this.clinics.findOne({ unitId: unit._id }).exec()) ??
      new this.clinics({ unitId: unit._id, ownerAccountId, isDemo: this.config.isDemo });
    clinic.set({
      name,
      address: {
        line1: String(p.address),
        city,
        state: String(p.state),
        pincode: String(p.pincode),
      },
    });
    await clinic.save();

    const registration = {
      council: String(p.registrationCouncil),
      number: String(p.registrationNumber),
      year: Number(p.registrationYear),
    };
    const fields = {
      name,
      accountId: ownerAccountId,
      unitId: unit._id,
      bio: typeof p.about === 'string' && p.about ? p.about : undefined,
      languages: list(p.languages),
      qualifications: list(p.qualifications).map((degree) => ({ degree })),
      specialties: [String(p.specialty) as SpecialtyKey],
      experienceYears: Number(p.experienceYears),
      registration,
      consultFee: Math.min(CONSULT_FEE_MAX, Math.round(Number(p.consultationFeeRupees) * 100)),
      // The booking fee is the platform's, not the doctor's: the lowest allowed until it is set.
      bookingFee: BOOKING_FEE_MIN,
      city: city.trim().toLowerCase(),
    };

    const existing = await this.doctors.findOne({ unitId: unit._id }).exec();
    const verification = { status: 'verified' as const, verifiedAt: new Date() };
    if (existing) {
      existing.set({ ...fields, verification: { ...existing.verification, ...verification } });
      // The doctor's own place stays first; the places of their links are kept (recomputed below).
      if (!existing.clinicIds.some((id) => id.equals(clinic._id)))
        existing.clinicIds.unshift(clinic._id);
      existing.isListed = computeIsListed(existing);
      if (existing.isListed) existing.slugLocked = true;
      await existing.save();
    } else {
      await retryOnSlugConflict(async () => {
        const slug = await uniqueSlug(baseSlug(name, city), async (s) =>
          Boolean(await this.doctors.exists({ slug: s }).exec()),
        );
        const doctor = new this.doctors({
          ...fields,
          clinicIds: [clinic._id],
          slug,
          verification,
          isDemo: this.config.isDemo,
        });
        doctor.isListed = computeIsListed(doctor);
        doctor.slugLocked = doctor.isListed;
        await doctor.save();
      });
    }
    // Doctors of the clinic, kept in step both ways.
    const doctor = await this.doctors.findOne({ unitId: unit._id }, { _id: 1 }).exec();
    if (doctor) {
      await this.clinics
        .updateOne({ _id: clinic._id }, { $addToSet: { doctorIds: doctor._id } })
        .exec();
      // Their links to Hospitals / Clinics are part of what patients see: recompute, never overwrite.
      await this.links.syncDoctor(doctor._id);
    }
    this.logger.log(`Published clinic application ${unit._id.toHexString()} as a doctor listing`);
  }

  /** An approved lab becomes a listing patients can find and send booking requests to. */
  private async publishLab(unit: UnitDocument): Promise<void> {
    const res = checkUnitProfile('lab', unit.profile ?? {});
    if (!res.ok) throw new Error('Approved lab application is incomplete');
    const p = res.profile as Record<string, string | number | boolean | undefined>;
    const name = String(p.labName);
    const cityLabel = String(p.city).trim();
    const fields = {
      name,
      cityLabel,
      city: cityLabel.toLowerCase(),
      address: String(p.address),
      nablAccredited: p.nablAccredited === true,
      homeCollection: p.homeCollection === true,
      turnaroundHours: typeof p.turnaroundHours === 'number' ? p.turnaroundHours : undefined,
      isListed: true,
    };
    const existing = await this.labs.findOne({ unitId: unit._id }).exec();
    if (existing) {
      // The address of a listing never changes under patients' feet: the slug stays.
      existing.set(fields);
      await existing.save();
    } else {
      await retryOnSlugConflict(async () => {
        const slug = await uniqueSlug(plainSlug(name, cityLabel, 'lab'), async (s) =>
          Boolean(await this.labs.exists({ slug: s }).exec()),
        );
        await new this.labs({
          ...fields,
          unitId: unit._id,
          slug,
          isDemo: this.config.isDemo,
        }).save();
      });
    }
    this.logger.log(`Published lab application ${unit._id.toHexString()} as a lab listing`);
  }

  private async unpublishLab(unit: UnitDocument): Promise<void> {
    const r = await this.labs.updateOne({ unitId: unit._id }, { $set: { isListed: false } }).exec();
    if (r.modifiedCount > 0) {
      this.logger.log(`Took lab application ${unit._id.toHexString()} off the patient site`);
    }
  }

  /**
   * An approved Hospital / Clinic becomes a listing patients can find, and gets the place where
   * patients are seen (a record of `clinics` that doctors can be linked to).
   */
  private async publishFacility(unit: UnitDocument, ownerAccountId: Types.ObjectId): Promise<void> {
    const res = checkUnitProfile('facility', unit.profile ?? {});
    if (!res.ok) throw new Error('Approved facility application is incomplete');
    const p = res.profile as Record<string, string | undefined>;
    const name = String(p.facilityName);
    const cityLabel = String(p.city).trim();

    const place =
      (await this.clinics.findOne({ unitId: unit._id }).exec()) ??
      new this.clinics({ unitId: unit._id, ownerAccountId, isDemo: this.config.isDemo });
    place.set({
      name,
      phone: p.phone,
      address: {
        line1: String(p.address),
        area: p.area || undefined,
        city: cityLabel,
        state: String(p.state),
        pincode: String(p.pincode),
      },
    });
    await place.save();

    const fields = {
      name,
      type: p.facilityType as FacilityType,
      about: p.about || undefined,
      phone: p.phone,
      city: cityLabel.toLowerCase(),
      cityLabel,
      state: String(p.state),
      area: p.area || undefined,
      addressLine: String(p.address),
      pincode: String(p.pincode),
      placeIds: [place._id],
      isListed: true,
    };
    const existing = await this.facilities.findOne({ unitId: unit._id }).exec();
    if (existing) {
      // The address of a listing never changes under patients' feet: the slug stays.
      // A suspension by Doqto (AD-02) outlives any approval of the owner's edits.
      existing.set({ ...fields, isListed: !existing.adminSuspendedAt });
      await existing.save();
    } else {
      await retryOnSlugConflict(async () => {
        const slug = await uniqueSlug(plainSlug(name, cityLabel, 'clinic'), async (s) =>
          Boolean(await this.facilities.exists({ slug: s }).exec()),
        );
        await new this.facilities({
          ...fields,
          unitId: unit._id,
          slug,
          isDemo: this.config.isDemo,
        }).save();
      });
    }
    // Doctors linked to it now show this place (or stop showing it).
    await this.links.syncFacility(unit._id);
    this.logger.log(`Published facility application ${unit._id.toHexString()} as a listing`);
  }

  private async unpublishFacility(unit: UnitDocument): Promise<void> {
    const r = await this.facilities
      .updateOne({ unitId: unit._id }, { $set: { isListed: false } })
      .exec();
    await this.links.syncFacility(unit._id);
    if (r.modifiedCount > 0) {
      this.logger.log(`Took facility ${unit._id.toHexString()} off the patient site`);
    }
  }

  /** Puts an approved photo on the listing of a doctor or a Hospital / Clinic. */
  async setPhoto(
    unitId: Types.ObjectId,
    kind: 'doctor' | 'facility',
    photoKey: string,
    photoUrl: string,
  ): Promise<void> {
    const model = kind === 'facility' ? this.facilities : this.doctors;
    await (model as Model<Doctor>).updateOne({ unitId }, { $set: { photoKey, photoUrl } }).exec();
  }

  private async unpublish(unit: UnitDocument): Promise<void> {
    const status = unit.status === 'rejected' ? 'rejected' : 'pending';
    const r = await this.doctors
      .updateOne({ unitId: unit._id }, { $set: { isListed: false, 'verification.status': status } })
      .exec();
    // A doctor who is off the site is off every clinic page too.
    const gone = await this.doctors.findOne({ unitId: unit._id }, { _id: 1 }).exec();
    if (gone) await this.links.syncDoctor(gone._id);
    if (r.modifiedCount > 0) {
      this.logger.log(`Took clinic application ${unit._id.toHexString()} off the patient site`);
    }
  }
}
