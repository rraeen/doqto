import {
  ACTIVE_APPOINTMENT_STATUSES,
  FACILITY_TYPES,
  OBJECT_ID_REGEX,
  PlatformClinicListSchema,
  PlatformClinicSchema,
  ProviderDirectoryQuerySchema,
  ProviderModerationRequestSchema,
  type AppointmentStatus,
  type FacilityType,
  type PlatformClinic,
  type PlatformClinicList,
  type PlatformClinicSummary,
  type VerificationStatus,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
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
import { AffiliationDoc } from '../console-auth/affiliation.schema';
import { AffiliationSyncService } from '../console-auth/affiliation-sync.service';
import { Organization, Unit, type UnitDocument } from '../console-auth/organization.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { cityFrom, matchesArea, pinFrom, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Doctor } from '../doctors/doctor.schema';
import { Facility, type FacilityDocument } from '../facilities/facility.schema';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import { containing, phoneDigits } from './provider-directory';

/** Emails to the owner of a Hospital / Clinic. Params: its name, then the reason. */
export const CLINIC_SUSPENDED_EMAIL = 'clinic_suspended';
export const CLINIC_RESTORED_EMAIL = 'clinic_restored';

interface Owner {
  name: string | null;
  phone: string | null;
  email: string | null;
}

/** One Hospital / Clinic: its service (the application) and, once approved, its public listing. */
interface Entry {
  unit: UnitDocument;
  listing: FacilityDocument | null;
}

/**
 * The Doqto team's hospitals and clinics list and detail (AD-02), and suspending or restoring one
 * with a reason. The rows are the services sent in (not drafts), as the dashboard counts them. A
 * suspension sits on the public listing, apart from verification and from anything the owner
 * edits: it takes the page off the site and stops new bookings at its place. Bookings already made
 * are left as they are. A person limited to zones reaches only those of their city, PIN or named
 * service (ZN-03).
 */
@Injectable()
export class PlatformClinicsService {
  private readonly logger = new Logger(PlatformClinicsService.name);

  constructor(
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    @InjectModel(Organization.name) private readonly organizations: Model<Organization>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(Clinic.name) private readonly places: Model<Clinic>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    @InjectModel(Appointment.name) private readonly appointments: Model<Appointment>,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    private readonly audit: AuditService,
    private readonly scope: PlatformScopeService,
    private readonly links: AffiliationSyncService,
  ) {}

  /** Hospitals and clinics number in the tens per city, so they are matched here, not in Mongo. */
  async list(user: PlatformUser, raw: unknown): Promise<PlatformClinicList> {
    const query = zodCheck(ProviderDirectoryQuerySchema, raw);
    const offset = decodeOffset(query.cursor);
    const entries = await this.entries(user, { kind: 'facility', status: { $ne: 'draft' } });
    const owners = await this.owners(entries);
    let rows = entries.map((e) => summary(e, owners.get(String(e.unit._id))));
    // `suspended` wins: each hospital or clinic is in exactly one filter.
    if (query.status) {
      rows = rows.filter(
        (r) => (r.suspended ? 'suspended' : r.verificationStatus) === query.status,
      );
    }
    if (query.q) {
      const rx = containing(query.q);
      const digits = phoneDigits(query.q);
      rows = rows.filter(
        (r) =>
          rx.test(r.name) ||
          rx.test(r.city ?? '') ||
          Boolean(digits && r.ownerPhone?.includes(digits)),
      );
    }
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const items = rows.slice(offset, offset + query.limit);
    return PlatformClinicListSchema.parse({
      items,
      nextCursor: offset + items.length < rows.length ? encodeOffset(offset + items.length) : null,
      total: rows.length,
    });
  }

  async one(user: PlatformUser, id: string): Promise<PlatformClinic> {
    return this.detail(await this.entry(user, id));
  }

  async suspend(user: PlatformUser, id: string, body: unknown): Promise<PlatformClinic> {
    const { reason } = zodCheck(ProviderModerationRequestSchema, body);
    const e = await this.entry(user, id);
    const f = e.listing;
    if (!f) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This hospital or clinic has no public listing yet. Decide on its application instead.',
      );
    }
    // The same reason again is a double press: nothing to record or send.
    if (f.adminSuspendedAt && f.adminSuspendedReason === reason) return this.detail(e);
    const wasSuspended = Boolean(f.adminSuspendedAt);
    f.adminSuspendedAt ??= new Date();
    f.adminSuspendedReason = reason;
    f.adminSuspendedBy = new Types.ObjectId(user.id);
    f.isListed = false;
    return this.apply(user, e.unit, f, 'clinic.suspend', wasSuspended, reason);
  }

  async restore(user: PlatformUser, id: string, body: unknown): Promise<PlatformClinic> {
    const { reason } = zodCheck(ProviderModerationRequestSchema, body);
    const e = await this.entry(user, id);
    const f = e.listing;
    if (!f?.adminSuspendedAt) return this.detail(e);
    f.adminSuspendedAt = undefined;
    f.adminSuspendedReason = undefined;
    f.adminSuspendedBy = undefined;
    // Back on the site only if the application still stands.
    f.isListed = e.unit.status === 'verified';
    return this.apply(user, e.unit, f, 'clinic.restore', true, reason);
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async apply(
    user: PlatformUser,
    unit: UnitDocument,
    f: FacilityDocument,
    action: 'clinic.suspend' | 'clinic.restore',
    wasSuspended: boolean,
    reason: string,
  ): Promise<PlatformClinic> {
    const saved = await f.save();
    // Linked doctors lose or regain this place.
    await this.links.syncFacility(unit._id);
    await this.audit.record({
      actorUserId: user.id,
      action,
      entity: 'facilities',
      entityId: saved._id,
      before: { suspended: wasSuspended },
      after: { suspended: Boolean(saved.adminSuspendedAt), listed: saved.isListed, reason },
    });
    const entry = { unit, listing: saved };
    const key = action === 'clinic.suspend' ? CLINIC_SUSPENDED_EMAIL : CLINIC_RESTORED_EMAIL;
    await this.tell(entry, key, reason);
    return this.detail(entry);
  }

  /** A failed email never undoes the change. */
  private async tell(e: Entry, templateKey: string, reason: string): Promise<void> {
    try {
      const to = (await this.owners([e])).get(String(e.unit._id))?.email;
      if (!to) return;
      await this.email.send({ to, templateKey, language: 'en', params: [nameOf(e), reason] });
    } catch {
      this.logger.warn(`Could not email the owner of ${String(e.unit._id)} (${templateKey})`);
    }
  }

  /** The services matching `filter` that the caller's zones reach, with their listings. */
  private async entries(user: PlatformUser, filter: FilterQuery<Unit>): Promise<Entry[]> {
    const units = await this.units.find(filter).exec();
    const areas = unrestricted(user) ? [] : await this.scope.areas(user);
    const visible = units.filter((u) =>
      matchesArea(
        user,
        { unitId: String(u._id), city: cityFrom(u.profile), pincode: pinFrom(u.profile) },
        areas,
      ),
    );
    const listings = visible.length
      ? await this.facilities.find({ unitId: { $in: visible.map((u) => u._id) } }).exec()
      : [];
    const byUnit = new Map(listings.map((f) => [String(f.unitId), f]));
    return visible.map((unit) => ({ unit, listing: byUnit.get(String(unit._id)) ?? null }));
  }

  /** A hospital or clinic outside the caller's zones is the same 404 as a missing one. */
  private async entry(user: PlatformUser, id: string): Promise<Entry> {
    const [found] = OBJECT_ID_REGEX.test(id)
      ? await this.entries(user, {
          _id: new Types.ObjectId(id),
          kind: 'facility',
          status: { $ne: 'draft' },
        })
      : [];
    if (!found) throw AppException.notFound('Hospital or clinic not found');
    return found;
  }

  /** By unit id: the account that owns the organization. */
  private async owners(entries: Entry[]): Promise<Map<string, Owner>> {
    if (entries.length === 0) return new Map();
    const orgs = await this.organizations
      .find({ _id: { $in: entries.map((e) => e.unit.organizationId) } }, { ownerAccountId: 1 })
      .lean()
      .exec();
    const accounts = await this.accounts
      .find({ _id: { $in: orgs.map((o) => o.ownerAccountId) } }, { name: 1, phone: 1, email: 1 })
      .lean()
      .exec();
    const accountById = new Map(accounts.map((a) => [String(a._id), a]));
    const ownerByOrg = new Map(
      orgs.map((o) => [String(o._id), accountById.get(String(o.ownerAccountId))]),
    );
    return new Map(
      entries.map((e) => {
        const a = ownerByOrg.get(String(e.unit.organizationId));
        return [
          String(e.unit._id),
          { name: a?.name ?? null, phone: a?.phone ?? null, email: a?.email ?? null },
        ];
      }),
    );
  }

  private async detail(e: Entry): Promise<PlatformClinic> {
    const { unit, listing: f } = e;
    const [places, links] = await Promise.all([
      f ? this.places.find({ _id: { $in: f.placeIds } }).exec() : [],
      this.affiliations.find({ facilityUnitId: unit._id, status: 'active' }).exec(),
    ]);
    const here = { clinicId: { $in: places.map((p) => p._id) } };
    const [owners, doctors, counts, upcoming, by] = await Promise.all([
      this.owners([e]),
      this.doctors
        .find({ _id: { $in: links.map((l) => l.doctorId) } }, { name: 1, isListed: 1 })
        .sort({ name: 1 })
        .exec(),
      this.appointments
        .aggregate<{ _id: AppointmentStatus; n: number }>([
          { $match: here },
          { $group: { _id: '$status', n: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ])
        .exec(),
      this.appointments
        .countDocuments({
          ...here,
          date: { $gte: istDate() },
          status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
        })
        .exec(),
      f?.adminSuspendedBy
        ? this.accounts.findById(f.adminSuspendedBy, { name: 1 }).lean().exec()
        : null,
    ]);
    const owner = owners.get(String(unit._id));
    const answer = (key: string): string | null => {
      const v = unit.profile?.[key];
      return typeof v === 'string' && v ? v : null;
    };
    const joined = (...parts: (string | null | undefined)[]) =>
      parts.filter(Boolean).join(', ') || null;
    const titles = new Map(links.map((l) => [String(l.doctorId), l.title ?? null]));
    return PlatformClinicSchema.parse({
      ...summary(e, owner),
      slug: f?.slug ?? null,
      ownerName: owner?.name ?? null,
      about: f ? (f.about ?? null) : answer('about'),
      phone: f ? (f.phone ?? null) : answer('phone'),
      addressLine: f ? joined(f.addressLine, f.area) : joined(answer('address'), answer('area')),
      state: f?.state ?? answer('state'),
      pincode: f?.pincode ?? answer('pincode'),
      registration: {
        authority: answer('registrationAuthority'),
        number: answer('registrationNumber'),
      },
      verifiedAt: unit.status === 'verified' ? (unit.reviewedAt?.toISOString() ?? null) : null,
      verificationNotes: unit.reviewNote ?? null,
      joinedAt: (unit as { createdAt?: Date }).createdAt?.toISOString() ?? null,
      places: places.map((p) => ({
        id: String(p._id),
        name: p.name,
        addressLine: [p.address.line1, p.address.area].filter(Boolean).join(', '),
        city: p.address.city,
        pincode: p.address.pincode,
      })),
      doctors: doctors.map((d) => ({
        id: String(d._id),
        name: d.name,
        title: titles.get(String(d._id)) ?? null,
        listed: d.isListed,
      })),
      bookings: {
        total: counts.reduce((sum, c) => sum + c.n, 0),
        upcoming,
        byStatus: counts.map((c) => ({ status: c._id, count: c.n })),
      },
      suspension: f?.adminSuspendedAt
        ? {
            reason: f.adminSuspendedReason ?? '',
            at: f.adminSuspendedAt.toISOString(),
            byName: by?.name ?? null,
          }
        : null,
    });
  }
}

const nameOf = ({ unit, listing }: Entry): string => listing?.name ?? unit.name;

function verification(status: string): VerificationStatus {
  return status === 'verified' || status === 'rejected' ? status : 'pending';
}

function summary(e: Entry, owner: Owner | undefined): PlatformClinicSummary {
  const { unit, listing: f } = e;
  const type = f?.type ?? (unit.profile?.facilityType as FacilityType | undefined);
  return {
    id: String(unit._id),
    name: nameOf(e),
    city: f?.cityLabel ?? cityFrom(unit.profile),
    type: type && FACILITY_TYPES.includes(type) ? type : null,
    ownerPhone: owner?.phone ?? null,
    verificationStatus: verification(unit.status),
    listed: f?.isListed ?? false,
    suspended: Boolean(f?.adminSuspendedAt),
  };
}
