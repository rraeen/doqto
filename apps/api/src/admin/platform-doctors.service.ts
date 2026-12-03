import {
  ACTIVE_APPOINTMENT_STATUSES,
  OBJECT_ID_REGEX,
  PlatformDoctorListSchema,
  PlatformDoctorSchema,
  ProviderDirectoryQuerySchema,
  ProviderModerationRequestSchema,
  type AppointmentStatus,
  type PlatformDoctor,
  type PlatformDoctorList,
  type PlatformDoctorSummary,
  type ProviderDirectoryStatus,
} from '@doqto/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type FilterQuery } from 'mongoose';
import { Appointment } from '../appointments/appointment.schema';
import { AuditService } from '../audit/audit.service';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { istDate } from '../common/time/ist';
import { Account } from '../console-auth/account.schema';
import { AffiliationSyncService } from '../console-auth/affiliation-sync.service';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Doctor, type DoctorDocument } from '../doctors/doctor.schema';
import { DoctorsService } from '../doctors/doctors.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import { User } from '../users/user.schema';
import { containing, phoneDigits } from './provider-directory';

/** Emails to the provider account of a doctor. Params: the doctor's name, then the reason. */
export const DOCTOR_SUSPENDED_EMAIL = 'doctor_suspended';
export const DOCTOR_RESTORED_EMAIL = 'doctor_restored';

interface Owner {
  name: string | null;
  phone: string | null;
}

/**
 * The Doqto team's doctors list and detail (AD-01), and suspending or restoring one with a reason.
 * A suspension is kept apart from verification and from anything the doctor controls; `isListed`
 * is recomputed from it, which takes the doctor off search and new bookings. Bookings already made
 * are left as they are. A person limited to zones reaches only the doctors whose city, own place
 * PIN or named service is theirs (ZN-03).
 */
@Injectable()
export class PlatformDoctorsService {
  private readonly logger = new Logger(PlatformDoctorsService.name);

  constructor(
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Appointment.name) private readonly appointments: Model<Appointment>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    private readonly audit: AuditService,
    private readonly scope: PlatformScopeService,
    private readonly listings: DoctorsService,
    private readonly links: AffiliationSyncService,
  ) {}

  async list(user: PlatformUser, raw: unknown): Promise<PlatformDoctorList> {
    const query = zodCheck(ProviderDirectoryQuerySchema, raw);
    const offset = decodeOffset(query.cursor);
    const and = await this.inZones(user);
    if (query.status) and.push(byStatus(query.status));
    if (query.q) and.push(await this.matching(query.q));
    const filter: FilterQuery<Doctor> = and.length ? { $and: and } : {};
    const [total, rows] = await Promise.all([
      this.doctors.countDocuments(filter).exec(),
      this.doctors.find(filter).sort({ name: 1, _id: 1 }).skip(offset).limit(query.limit).exec(),
    ]);
    const owners = await this.owners(rows);
    return PlatformDoctorListSchema.parse({
      items: rows.map((d) => summary(d, owners.get(String(d._id)))),
      nextCursor: offset + rows.length < total ? encodeOffset(offset + rows.length) : null,
      total,
    });
  }

  /** How many doctors the list would show this person, by the same status and zone rules (AD-07). */
  async count(user: PlatformUser, status?: ProviderDirectoryStatus): Promise<number> {
    const and = await this.inZones(user);
    if (status) and.push(byStatus(status));
    return this.doctors.countDocuments(and.length ? { $and: and } : {}).exec();
  }

  async one(user: PlatformUser, id: string): Promise<PlatformDoctor> {
    return this.detail(await this.doctor(user, id));
  }

  async suspend(user: PlatformUser, id: string, body: unknown): Promise<PlatformDoctor> {
    const { reason } = zodCheck(ProviderModerationRequestSchema, body);
    const d = await this.doctor(user, id);
    // The same reason again is a double press: nothing to record or send.
    if (d.adminSuspendedAt && d.adminSuspendedReason === reason) return this.detail(d);
    const wasSuspended = Boolean(d.adminSuspendedAt);
    d.adminSuspendedAt ??= new Date();
    d.adminSuspendedReason = reason;
    d.adminSuspendedBy = new Types.ObjectId(user.id);
    return this.apply(user, d, 'doctor.suspend', wasSuspended, reason, DOCTOR_SUSPENDED_EMAIL);
  }

  async restore(user: PlatformUser, id: string, body: unknown): Promise<PlatformDoctor> {
    const { reason } = zodCheck(ProviderModerationRequestSchema, body);
    const d = await this.doctor(user, id);
    if (!d.adminSuspendedAt) return this.detail(d);
    d.adminSuspendedAt = undefined;
    d.adminSuspendedReason = undefined;
    d.adminSuspendedBy = undefined;
    return this.apply(user, d, 'doctor.restore', true, reason, DOCTOR_RESTORED_EMAIL);
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async apply(
    user: PlatformUser,
    d: DoctorDocument,
    action: 'doctor.suspend' | 'doctor.restore',
    wasSuspended: boolean,
    reason: string,
    templateKey: string,
  ): Promise<PlatformDoctor> {
    // Optimistic concurrency: a doctor's edit or another decision at the same moment makes it 409.
    const saved = await this.listings.saveWithListing(d);
    await this.links.syncDoctor(saved._id);
    await this.audit.record({
      actorUserId: user.id,
      action,
      entity: 'doctors',
      entityId: saved._id,
      before: { suspended: wasSuspended },
      after: { suspended: Boolean(saved.adminSuspendedAt), listed: saved.isListed, reason },
    });
    await this.tell(saved, templateKey, reason);
    return this.detail(saved);
  }

  /** A failed email never undoes the change. */
  private async tell(d: DoctorDocument, templateKey: string, reason: string): Promise<void> {
    if (!d.accountId) return;
    try {
      const account = await this.accounts.findById(d.accountId, { email: 1 }).lean().exec();
      if (!account?.email) return;
      await this.email.send({
        to: account.email,
        templateKey,
        language: 'en',
        params: [d.name, reason],
      });
    } catch {
      this.logger.warn(`Could not email doctor ${String(d._id)} (${templateKey})`);
    }
  }

  /** The extra conditions for a limited person: nothing assigned matches nothing. */
  private async inZones(user: PlatformUser): Promise<FilterQuery<Doctor>[]> {
    if (unrestricted(user)) return [];
    const areas = await this.scope.areas(user);
    const cities = areas.map((a) => a.city.trim().toLowerCase()).filter(Boolean);
    const pins = areas.flatMap((a) => [...a.pincodes]);
    const units = (user.scope?.shopUnitIds ?? []).filter((id) => OBJECT_ID_REGEX.test(id));
    const or: FilterQuery<Doctor>[] = [];
    if (cities.length) or.push({ city: { $in: cities } });
    if (pins.length) {
      const places = await this.clinics
        .find({ 'address.pincode': { $in: pins } }, { _id: 1 })
        .lean()
        .exec();
      or.push({ 'clinicIds.0': { $in: places.map((c) => c._id) } });
    }
    if (units.length) or.push({ unitId: { $in: units.map((id) => new Types.ObjectId(id)) } });
    return [or.length ? { $or: or } : { _id: { $in: [] } }];
  }

  private async matching(q: string): Promise<FilterQuery<Doctor>> {
    const rx = containing(q);
    const or: FilterQuery<Doctor>[] = [{ name: rx }, { city: rx }];
    const digits = phoneDigits(q);
    if (digits) {
      const phone = containing(digits);
      const [accounts, users] = await Promise.all([
        this.accounts.find({ phone }, { _id: 1 }).limit(200).lean().exec(),
        this.users.find({ phone }, { _id: 1 }).limit(200).lean().exec(),
      ]);
      or.push(
        { accountId: { $in: accounts.map((a) => a._id) } },
        { userId: { $in: users.map((u) => u._id) } },
      );
    }
    return { $or: or };
  }

  /** A doctor outside the caller's zones is the same 404 as a missing one. */
  private async doctor(user: PlatformUser, id: string): Promise<DoctorDocument> {
    const d = OBJECT_ID_REGEX.test(id)
      ? await this.doctors
          .findOne({ $and: [{ _id: new Types.ObjectId(id) }, ...(await this.inZones(user))] })
          .exec()
      : null;
    if (!d) throw AppException.notFound('Doctor not found');
    return d;
  }

  /** By doctor id: the provider account that applied, or the user of the older onboarding. */
  private async owners(rows: DoctorDocument[]): Promise<Map<string, Owner>> {
    const accountIds = rows.flatMap((d) => (d.accountId ? [d.accountId] : []));
    const userIds = rows.flatMap((d) => (!d.accountId && d.userId ? [d.userId] : []));
    const [accounts, users] = await Promise.all([
      accountIds.length
        ? this.accounts
            .find({ _id: { $in: accountIds } }, { name: 1, phone: 1 })
            .lean()
            .exec()
        : [],
      userIds.length
        ? this.users
            .find({ _id: { $in: userIds } }, { phone: 1 })
            .lean()
            .exec()
        : [],
    ]);
    const byAccount = new Map(accounts.map((a) => [String(a._id), a]));
    const byUser = new Map(users.map((u) => [String(u._id), u]));
    return new Map(
      rows.map((d) => {
        const account = byAccount.get(String(d.accountId));
        const phone = account?.phone ?? byUser.get(String(d.userId))?.phone ?? null;
        return [String(d._id), { name: account?.name ?? null, phone }];
      }),
    );
  }

  private async detail(d: DoctorDocument): Promise<PlatformDoctor> {
    const [owners, places, counts, upcoming, by] = await Promise.all([
      this.owners([d]),
      this.clinics.find({ _id: { $in: d.clinicIds } }).exec(),
      this.appointments
        .aggregate<{ _id: AppointmentStatus; n: number }>([
          { $match: { doctorId: d._id } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ])
        .exec(),
      this.appointments
        .countDocuments({
          doctorId: d._id,
          date: { $gte: istDate() },
          status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
        })
        .exec(),
      d.adminSuspendedBy
        ? this.accounts.findById(d.adminSuspendedBy, { name: 1 }).lean().exec()
        : null,
    ]);
    const owner = owners.get(String(d._id));
    const placeById = new Map(places.map((p) => [String(p._id), p]));
    return PlatformDoctorSchema.parse({
      ...summary(d, owner),
      slug: d.slug,
      ownerName: owner?.name ?? null,
      gender: d.gender ?? null,
      bio: d.bio ?? null,
      languages: [...d.languages],
      qualifications: d.qualifications.map((q) =>
        [q.degree, q.institute, q.year].filter(Boolean).join(', '),
      ),
      experienceYears: d.experienceYears ?? null,
      consultFeePaise: d.consultFee ?? null,
      bookingFeePaise: d.bookingFee ?? null,
      registration: {
        council: d.registration.council,
        number: d.registration.number,
        year: d.registration.year,
      },
      verifiedAt: d.verification.verifiedAt?.toISOString() ?? null,
      verificationNotes: d.verification.notes ?? null,
      joinedAt: d.createdAt?.toISOString() ?? null,
      places: d.clinicIds.flatMap((id, i) => {
        const p = placeById.get(String(id));
        if (!p) return [];
        return {
          id: String(p._id),
          name: p.name,
          addressLine: [p.address.line1, p.address.area].filter(Boolean).join(', '),
          city: p.address.city,
          pincode: p.address.pincode,
          primary: i === 0,
        };
      }),
      bookings: {
        total: counts.reduce((sum, c) => sum + c.n, 0),
        upcoming,
        byStatus: counts.map((c) => ({ status: c._id, count: c.n })),
      },
      suspension: d.adminSuspendedAt
        ? {
            reason: d.adminSuspendedReason ?? '',
            at: d.adminSuspendedAt.toISOString(),
            byName: by?.name ?? null,
          }
        : null,
    });
  }
}

/** `suspended` wins: the other filters leave suspended doctors out. */
function byStatus(status: ProviderDirectoryStatus): FilterQuery<Doctor> {
  return status === 'suspended'
    ? { adminSuspendedAt: { $ne: null } }
    : { adminSuspendedAt: null, 'verification.status': status };
}

function summary(d: DoctorDocument, owner: Owner | undefined): PlatformDoctorSummary {
  return {
    id: String(d._id),
    name: d.name,
    city: d.city ?? null,
    specialties: [...d.specialties],
    ownerPhone: owner?.phone ?? null,
    verificationStatus: d.verification.status,
    listed: d.isListed,
    suspended: Boolean(d.adminSuspendedAt),
  };
}
