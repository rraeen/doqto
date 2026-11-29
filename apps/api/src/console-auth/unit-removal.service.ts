import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Appointment } from '../appointments/appointment.schema';
import { AuditService } from '../audit/audit.service';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { Doctor } from '../doctors/doctor.schema';
import { Facility } from '../facilities/facility.schema';
import { Review } from '../reviews/review.schema';
import { DoctorStatusEntity } from '../status/doctor-status.schema';
import { Lab, LabBooking, LabCategory, LabTest } from '../labs/lab.schema';
import { PharmacyCart } from '../pharmacy/pharmacy-cart.schema';
import { PharmacyInvoice } from '../pharmacy/pharmacy-invoice.schema';
import { PharmacyLedgerEntry } from '../pharmacy/pharmacy-ledger.schema';
import { PharmacyOrder } from '../pharmacy/pharmacy-order.schema';
import {
  PharmacyCategory,
  PharmacyCommissionHistory,
  PharmacyProduct,
  PharmacyShop,
  StockMovement,
} from '../pharmacy/pharmacy.schema';
import { ScheduleEntity } from '../schedules/schedule.schema';
import { AffiliationDoc } from './affiliation.schema';
import { Membership, Unit, type UnitDocument } from './organization.schema';

/** Statuses an application can be deleted in, by who deletes it. */
export const OWNER_DELETABLE = ['draft', 'changes_requested', 'rejected'] as const;
export const ADMIN_DELETABLE = ['rejected'] as const;

/**
 * Permanently deletes a Hospital / Clinic, lab or pharmacy application with everything it created.
 * Refused while patients' records depend on it (appointments, bookings, orders, invoices) or doctors
 * are still linked, so nothing is left pointing at a service that no longer exists.
 */
@Injectable()
export class UnitRemovalService {
  constructor(
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Review.name) private readonly reviews: Model<Review>,
    @InjectModel(DoctorStatusEntity.name) private readonly statuses: Model<DoctorStatusEntity>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    @InjectModel(Appointment.name) private readonly appointments: Model<Appointment>,
    @InjectModel(ScheduleEntity.name) private readonly schedules: Model<ScheduleEntity>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(LabCategory.name) private readonly labCategories: Model<LabCategory>,
    @InjectModel(LabTest.name) private readonly labTests: Model<LabTest>,
    @InjectModel(LabBooking.name) private readonly labBookings: Model<LabBooking>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(StockMovement.name) private readonly stock: Model<StockMovement>,
    @InjectModel(PharmacyCommissionHistory.name)
    private readonly commissions: Model<PharmacyCommissionHistory>,
    @InjectModel(PharmacyCart.name) private readonly carts: Model<PharmacyCart>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyInvoice.name) private readonly invoices: Model<PharmacyInvoice>,
    @InjectModel(PharmacyLedgerEntry.name) private readonly ledger: Model<PharmacyLedgerEntry>,
    private readonly audit: AuditService,
  ) {}

  async remove(
    actor: { id: string },
    unit: UnitDocument,
    allowed: readonly string[],
    by: 'admin' | 'owner',
  ): Promise<void> {
    if (!allowed.includes(unit.status)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This application cannot be deleted in its current state.',
        { status: unit.status },
      );
    }
    const busy = await this.dependants(unit);
    if (Object.values(busy).some((n) => n > 0)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This service is still in use (doctors, appointments, bookings or orders). Clear them first.',
        busy,
      );
    }
    await this.purge(unit);
    await this.memberships.deleteMany({ unitId: unit._id }).exec();
    await this.units.deleteOne({ _id: unit._id }).exec();
    await this.audit.record({
      actorUserId: actor.id,
      action: `application.delete.${by}`,
      entity: 'unit',
      entityId: unit._id,
      before: { status: unit.status, kind: unit.kind, name: unit.name },
    });
  }

  /** What still depends on this service, by name. All zero means it can go. */
  private async dependants(unit: UnitDocument): Promise<Record<string, number>> {
    const unitId = unit._id;
    if (unit.kind === 'doctor') {
      const doctor = await this.doctors.findOne({ unitId }, { _id: 1 }).exec();
      const [openLinks, appointments, reviews] = await Promise.all([
        this.affiliations.countDocuments({ doctorUnitId: unitId, open: true }).exec(),
        doctor ? this.appointments.countDocuments({ doctorId: doctor._id }).exec() : 0,
        doctor ? this.reviews.countDocuments({ doctorId: doctor._id }).exec() : 0,
      ]);
      return { openLinks, appointments, reviews };
    }
    if (unit.kind === 'facility') {
      const place = await this.clinics.findOne({ unitId }, { _id: 1 }).exec();
      const [openLinks, appointments, schedules] = await Promise.all([
        this.affiliations.countDocuments({ facilityUnitId: unitId, open: true }).exec(),
        place ? this.appointments.countDocuments({ clinicId: place._id }).exec() : 0,
        place ? this.schedules.countDocuments({ clinicId: place._id }).exec() : 0,
      ]);
      return { openLinks, appointments, schedules };
    }
    if (unit.kind === 'lab') {
      return { bookings: await this.labBookings.countDocuments({ unitId }).exec() };
    }
    const [orders, invoices, ledger] = await Promise.all([
      this.orders.countDocuments({ unitId }).exec(),
      this.invoices.countDocuments({ unitId }).exec(),
      this.ledger.countDocuments({ unitId }).exec(),
    ]);
    return { orders, invoices, ledger };
  }

  private async purge(unit: UnitDocument): Promise<void> {
    const unitId = unit._id;
    if (unit.kind === 'doctor') {
      const doctor = await this.doctors.findOne({ unitId }, { _id: 1 }).exec();
      if (doctor) {
        await Promise.all([
          this.schedules.deleteMany({ doctorId: doctor._id }).exec(),
          this.statuses.deleteMany({ doctorId: doctor._id }).exec(),
          this.clinics.updateMany({}, { $pull: { doctorIds: doctor._id } }).exec(),
          this.doctors.deleteOne({ _id: doctor._id }).exec(),
        ]);
      }
      await this.clinics.deleteMany({ unitId }).exec();
      await this.affiliations.deleteMany({ doctorUnitId: unitId }).exec(); // only ended ones
    } else if (unit.kind === 'facility') {
      await this.facilities.deleteOne({ unitId }).exec();
      await this.clinics.deleteMany({ unitId }).exec();
      await this.affiliations.deleteMany({ facilityUnitId: unitId }).exec(); // only ended ones
    } else if (unit.kind === 'lab') {
      await Promise.all([
        this.labs.deleteMany({ unitId }).exec(),
        this.labCategories.deleteMany({ unitId }).exec(),
        this.labTests.deleteMany({ unitId }).exec(),
      ]);
    } else {
      await Promise.all([
        this.shops.deleteMany({ unitId }).exec(),
        this.categories.deleteMany({ unitId }).exec(),
        this.products.deleteMany({ unitId }).exec(),
        this.stock.deleteMany({ unitId }).exec(),
        this.commissions.deleteMany({ unitId }).exec(),
        this.carts.deleteMany({ unitId }).exec(),
      ]);
    }
  }
}
