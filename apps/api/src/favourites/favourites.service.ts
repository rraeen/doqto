import { FAVOURITES_MAX, type FavouriteList } from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { Doctor } from '../doctors/doctor.schema';
import { toListItem } from '../doctors/doctor.mappers';
import { Favourite } from './favourite.schema';

/**
 * Doctors a patient saved. Private: only the patient reads their list, and nothing counts or
 * shows how many people saved a doctor (it must never influence ranking).
 */
@Injectable()
export class FavouritesService {
  constructor(
    @InjectModel(Favourite.name) private readonly favourites: Model<Favourite>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
  ) {}

  /** Saved doctors who are still listed, newest saved first. A doctor who unlisted drops out. */
  async list(userId: string): Promise<FavouriteList> {
    const rows = await this.favourites
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(FAVOURITES_MAX)
      .exec();
    if (rows.length === 0) return { items: [] };
    const doctors = await this.doctors
      .find({ _id: { $in: rows.map((r) => r.doctorId) }, isListed: true })
      .exec();
    const clinics = new Map(
      (
        await this.clinics
          .find({ _id: { $in: doctors.flatMap((d) => d.clinicIds.slice(0, 1)) } })
          .exec()
      ).map((c) => [c._id.toHexString(), c] as const),
    );
    const byId = new Map(doctors.map((d) => [d._id.toHexString(), d] as const));
    const items = rows
      .map((r) => byId.get(r.doctorId.toHexString()))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => toListItem(d, clinics.get(d.clinicIds[0]?.toHexString() ?? ''), null));
    return { items };
  }

  /** Saves a doctor. Saving again changes nothing. */
  async add(userId: string, doctorId: string): Promise<void> {
    if (!isValidObjectId(doctorId)) throw AppException.notFound('Doctor not found');
    const doctor = await this.doctors.findOne({ _id: doctorId, isListed: true }, { _id: 1 }).exec();
    if (!doctor) throw AppException.notFound('Doctor not found');
    const user = new Types.ObjectId(userId);
    const existing = await this.favourites.exists({ userId: user, doctorId: doctor._id });
    if (existing) return;
    if ((await this.favourites.countDocuments({ userId: user })) >= FAVOURITES_MAX) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        `You can save up to ${FAVOURITES_MAX} doctors. Remove some first.`,
      );
    }
    try {
      await this.favourites.create({ userId: user, doctorId: doctor._id });
    } catch (e) {
      // Saved twice at once: the unique index let one through, which is what was wanted.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }

  /** Removes a saved doctor. Removing one that is not saved changes nothing. */
  async remove(userId: string, doctorId: string): Promise<void> {
    if (!isValidObjectId(doctorId)) return;
    await this.favourites
      .deleteOne({ userId: new Types.ObjectId(userId), doctorId: new Types.ObjectId(doctorId) })
      .exec();
  }
}
