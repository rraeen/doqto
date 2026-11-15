import {
  AFFILIATIONS_OPEN_MAX,
  AFFILIATION_SEARCH_MIN,
  CreateAffiliationRequestSchema,
  RespondAffiliationRequestSchema,
  UpdateAffiliationRequestSchema,
  doctorReference,
  type Affiliation,
  type AffiliationCandidate,
  type AffiliationCandidateList,
  type AffiliationList,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { Clinic } from '../clinics/clinic.schema';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Doctor, type DoctorDocument } from '../doctors/doctor.schema';
import { searchTokens, specialtyKeysFor, wordStart } from '../search/search-text';
import { Facility, type FacilityDocument } from '../facilities/facility.schema';
import { AffiliationDoc, type AffiliationDocument } from './affiliation.schema';
import { AffiliationSyncService } from './affiliation-sync.service';
import { Unit } from './organization.schema';
import { requireOwner, requirePermission, WorkspacesService } from './workspaces.service';

const OPEN = ['invited', 'requested', 'active'] as const;
const CANDIDATES_MAX = 8;
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
const invalid = (message: string, path: string) =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
    issues: [{ path, message }],
  });

/** Who is acting, and for which side of the link. */
type Actor =
  | { side: 'doctor'; unitId: Types.ObjectId; doctor: DoctorDocument }
  | { side: 'facility'; unitId: Types.ObjectId; facility: FacilityDocument };

/**
 * Doctors at a Hospital / Clinic (ADR 0009). A clinic invites a doctor, or a doctor asks to join;
 * the other side answers; either side can end the link, which is never deleted. Every change keeps
 * the public listings in step through `AffiliationSyncService`, and is written to the audit log.
 */
@Injectable()
export class AffiliationsService {
  constructor(
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    private readonly workspaces: WorkspacesService,
    private readonly sync: AffiliationSyncService,
    private readonly audit: AuditService,
  ) {}

  // ---- who is acting ---------------------------------------------------------------------------

  /**
   * A doctor service (its owner) or a Hospital / Clinic (the owner, or staff who may manage
   * doctors). Both must be approved and listed; anything else cannot link.
   */
  private async actor(accountId: string, unitId: string): Promise<Actor> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'doctor' && ws.kind !== 'facility') {
      throw AppException.notFound('This service has no doctors to link');
    }
    if (ws.status !== 'verified') {
      throw AppException.forbidden('Linking opens once Doqto approves your application');
    }
    const uid = new Types.ObjectId(unitId);
    if (ws.kind === 'doctor') {
      requireOwner(ws);
      const doctor = await this.doctors.findOne({ unitId: uid }).exec();
      if (!doctor?.isListed) throw conflict('Your profile is not listed yet');
      return { side: 'doctor', unitId: uid, doctor };
    }
    requirePermission(ws, 'doctors');
    const facility = await this.facilities.findOne({ unitId: uid, isListed: true }).exec();
    if (!facility) throw conflict('Your Hospital / Clinic is not listed yet');
    return { side: 'facility', unitId: uid, facility };
  }

  // ---- reading ---------------------------------------------------------------------------------

  async list(accountId: string, unitId: string): Promise<AffiliationList> {
    const a = await this.actor(accountId, unitId);
    const filter = a.side === 'doctor' ? { doctorUnitId: a.unitId } : { facilityUnitId: a.unitId };
    const rows = await this.affiliations.find(filter).sort({ createdAt: -1 }).limit(200).exec();
    return { items: await this.hydrate(rows), side: a.side };
  }

  private async hydrate(rows: AffiliationDocument[]): Promise<Affiliation[]> {
    if (rows.length === 0) return [];
    const [doctors, facilities, places] = await Promise.all([
      this.doctors.find({ _id: { $in: rows.map((r) => r.doctorId) } }).exec(),
      this.facilities.find({ unitId: { $in: rows.map((r) => r.facilityUnitId) } }).exec(),
      this.clinics.find({ _id: { $in: rows.map((r) => r.placeId) } }).exec(),
    ]);
    const doctorBy = new Map(doctors.map((d) => [d._id.toHexString(), d]));
    const facilityBy = new Map(facilities.map((f) => [f.unitId.toHexString(), f]));
    const placeBy = new Map(places.map((p) => [p._id.toHexString(), p]));
    const out: Affiliation[] = [];
    for (const r of rows) {
      const d = doctorBy.get(r.doctorId.toHexString());
      const f = facilityBy.get(r.facilityUnitId.toHexString());
      const p = placeBy.get(r.placeId.toHexString());
      if (!d || !f || !p) continue;
      out.push({
        id: r.id,
        status: r.status,
        initiatedBy: r.initiatedBy,
        doctor: {
          id: d.id,
          unitId: r.doctorUnitId.toHexString(),
          name: d.name,
          slug: d.slug,
          reference: doctorReference(d.id),
          photoUrl: d.photoUrl ?? null,
          specialties: d.specialties,
        },
        facility: { unitId: f.unitId.toHexString(), name: f.name, slug: f.slug, city: f.cityLabel },
        place: { id: p.id, name: p.name, addressLine: f.addressLine },
        title: r.title ?? null,
        consent: { frontDesk: r.frontDesk },
        createdAt: r.createdAt.toISOString(),
        respondedAt: r.respondedAt?.toISOString() ?? null,
        endedAt: r.endedAt?.toISOString() ?? null,
        endedBy: r.endedBy ?? null,
      });
    }
    return out;
  }

  private async one(id: string, a: Actor): Promise<AffiliationDocument> {
    const row = isValidObjectId(id) ? await this.affiliations.findById(id).exec() : null;
    const mine =
      row &&
      (a.side === 'doctor'
        ? row.doctorUnitId.equals(a.unitId)
        : row.facilityUnitId.equals(a.unitId));
    if (!row || !mine) throw AppException.notFound('Link not found');
    return row;
  }

  private async view(row: AffiliationDocument): Promise<Affiliation> {
    const [item] = await this.hydrate([row]);
    if (!item) throw AppException.notFound('Link not found');
    return item;
  }

  // ---- starting a link -------------------------------------------------------------------------

  /** A clinic invites a doctor, or a doctor asks to join a clinic. */
  async create(accountId: string, unitId: string, body: unknown): Promise<Affiliation> {
    const a = await this.actor(accountId, unitId);
    const input = zodCheck(CreateAffiliationRequestSchema, body);
    if (a.side === 'facility' && !input.doctor) {
      throw invalid('Name the doctor to invite', 'doctor');
    }
    if (a.side === 'doctor' && !input.facility) {
      throw invalid('Name the hospital or clinic to join', 'facility');
    }
    if (a.side === 'doctor' && input.title) {
      throw invalid('The clinic chooses your title', 'title');
    }

    const { doctor, facility } =
      a.side === 'facility'
        ? { doctor: await this.findDoctor(input.doctor!), facility: a.facility }
        : { doctor: a.doctor, facility: await this.findFacility(input.facility!) };
    const placeId = facility.placeIds[0];
    if (!placeId) throw conflict('This hospital or clinic has no place set up yet');
    if (!doctor.unitId) throw conflict('This doctor is not set up in the console yet');

    const open = await this.affiliations.countDocuments({
      ...(a.side === 'doctor' ? { doctorUnitId: a.unitId } : { facilityUnitId: a.unitId }),
      status: { $in: OPEN },
    });
    if (open >= AFFILIATIONS_OPEN_MAX) {
      throw conflict(`You can have up to ${AFFILIATIONS_OPEN_MAX} open links. End some first.`);
    }

    const existing = await this.affiliations
      .findOne({ doctorId: doctor._id, placeId, open: true })
      .exec();
    if (existing) {
      if (existing.status === 'active') throw conflict('This doctor already works here');
      if (existing.initiatedBy === a.side) {
        throw conflict(
          existing.status === 'invited'
            ? 'This doctor has already been invited'
            : 'You have already asked to join',
        );
      }
      // The other side already started it: this is the answer.
      return this.respondTo(existing, a, 'accept', accountId);
    }

    try {
      const created = await this.affiliations.create({
        doctorId: doctor._id,
        doctorUnitId: doctor.unitId,
        placeId,
        facilityUnitId: facility.unitId,
        status: a.side === 'facility' ? 'invited' : 'requested',
        open: true,
        initiatedBy: a.side,
        initiatedByAccountId: new Types.ObjectId(accountId),
        frontDesk: 'none',
        ...(input.title ? { title: input.title } : {}),
      });
      await this.record(accountId, 'affiliation.create', created, { side: a.side });
      return this.view(created);
    } catch (e) {
      // Two people started it at once: the unique index let one through.
      if ((e as { code?: number }).code === 11000) throw conflict('This link already exists');
      throw e;
    }
  }

  /**
   * Who this service can link with, found by a few typed words. A clinic finds listed doctors by
   * name, city or speciality (or the `DR-…` ID); a doctor finds listed Hospitals / Clinics by name,
   * area, city or state. Each word narrows the result; at most eight come back, each with whether
   * a link is already open.
   */
  async candidates(
    accountId: string,
    unitId: string,
    q: string,
  ): Promise<AffiliationCandidateList> {
    const a = await this.actor(accountId, unitId);
    // "Dr" in front of a name is a title, not part of the name.
    const tokens = searchTokens(q ?? '').filter((t) => t !== 'dr' && t !== 'dr.');
    if (tokens.join('').length < AFFILIATION_SEARCH_MIN) return { items: [] };

    if (a.side === 'facility') {
      const placeId = a.facility.placeIds[0];
      const ref = /^DR-?[A-Z0-9]{6}$/i.test(q.trim())
        ? await this.findDoctor(q).catch(() => null)
        : null;
      const found = ref
        ? [ref]
        : await this.doctors
            .find({
              isListed: true,
              unitId: { $exists: true },
              $and: tokens.map((t) => {
                const rx = wordStart(t);
                const keys = specialtyKeysFor(t);
                return {
                  $or: [
                    { name: rx },
                    { city: rx },
                    ...(keys.length ? [{ specialties: { $in: keys } }] : []),
                  ],
                };
              }),
            })
            .sort({ name: 1 })
            .limit(CANDIDATES_MAX)
            .exec();
      const open = placeId
        ? await this.affiliations
            .find({ placeId, open: true, doctorId: { $in: found.map((d) => d._id) } })
            .exec()
        : [];
      const by = new Map(open.map((r) => [r.doctorId.toHexString(), r]));
      return {
        items: found.map((d) => {
          const r = by.get(d._id.toHexString());
          return {
            kind: 'doctor' as const,
            ref: d.id,
            name: d.name,
            photoUrl: d.photoUrl ?? null,
            specialties: d.specialties,
            reference: doctorReference(d.id),
            // Stored as a lower-case slug (`hubballi`); show it as a name.
            where: (d.city ?? '').replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase()),
            link: r ? r.status : ('none' as const),
            byYou: r ? r.initiatedBy === 'facility' : false,
          };
        }) as AffiliationCandidate[],
      };
    }

    const found = await this.facilities
      .find({
        isListed: true,
        'placeIds.0': { $exists: true },
        $and: tokens.map((t) => {
          const rx = wordStart(t);
          return { $or: [{ name: rx }, { area: rx }, { cityLabel: rx }, { state: rx }] };
        }),
      })
      .sort({ name: 1 })
      .limit(CANDIDATES_MAX)
      .exec();
    const open = await this.affiliations
      .find({
        doctorUnitId: a.unitId,
        open: true,
        facilityUnitId: { $in: found.map((f) => f.unitId) },
      })
      .exec();
    const by = new Map(open.map((r) => [r.facilityUnitId.toHexString(), r]));
    return {
      items: found.map((f) => {
        const r = by.get(f.unitId.toHexString());
        return {
          kind: 'facility' as const,
          ref: f.slug,
          name: f.name,
          photoUrl: f.photoUrl ?? null,
          specialties: [],
          reference: null,
          where: [f.area, f.cityLabel].filter(Boolean).join(', '),
          link: r ? r.status : ('none' as const),
          byYou: r ? r.initiatedBy === 'doctor' : false,
        };
      }) as AffiliationCandidate[],
    };
  }

  /** A doctor, by the full id or the short `DR-…` ID. Only listed doctors can be found. */
  private async findDoctor(ref: string): Promise<DoctorDocument> {
    const r = ref.trim();
    if (/^[a-f0-9]{24}$/i.test(r)) {
      const d = await this.doctors.findOne({ _id: r, isListed: true }).exec();
      if (!d) throw AppException.notFound('No listed doctor has this ID');
      return d;
    }
    const m = /^DR-?([A-Z0-9]{6})$/i.exec(r);
    if (!m) throw invalid('Use the doctor ID, like DR-A1B2C3', 'doctor');
    const found = await this.doctors
      .find({
        isListed: true,
        $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${m[1]}$`, options: 'i' } },
      })
      .limit(3)
      .exec();
    if (found.length === 0) throw AppException.notFound('No listed doctor has this ID');
    if (found.length > 1)
      throw conflict('This ID matches more than one doctor. Use the full doctor ID.');
    return found[0]!;
  }

  private async findFacility(slug: string): Promise<FacilityDocument> {
    const f = await this.facilities
      .findOne({ slug: slug.trim().toLowerCase(), isListed: true })
      .exec();
    if (!f) throw AppException.notFound('No listed hospital or clinic has this address');
    return f;
  }

  // ---- answering, ending, changing -------------------------------------------------------------

  async respond(
    accountId: string,
    unitId: string,
    id: string,
    body: unknown,
  ): Promise<Affiliation> {
    const a = await this.actor(accountId, unitId);
    const { decision } = zodCheck(RespondAffiliationRequestSchema, body);
    const row = await this.one(id, a);
    return this.respondTo(row, a, decision, accountId);
  }

  private async respondTo(
    row: AffiliationDocument,
    a: Actor,
    decision: 'accept' | 'decline',
    accountId: string,
  ): Promise<Affiliation> {
    // Only the side that did not start it can answer.
    if (row.initiatedBy === a.side) {
      throw AppException.forbidden('The other side answers; you can withdraw it instead');
    }
    if (row.status !== 'invited' && row.status !== 'requested') {
      throw conflict('This link has already been answered');
    }
    const accept = decision === 'accept';
    const now = new Date();
    const updated = await this.affiliations
      .findOneAndUpdate(
        { _id: row._id, status: row.status },
        {
          $set: {
            status: accept ? 'active' : 'declined',
            open: accept,
            respondedAt: now,
            respondedByAccountId: new Types.ObjectId(accountId),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This link has already been answered');
    await this.record(accountId, `affiliation.${accept ? 'accept' : 'decline'}`, updated, {
      side: a.side,
    });
    if (accept) await this.syncAll(updated);
    return this.view(updated);
  }

  /** Either side, any time. A pending link can only be withdrawn by the side that started it. */
  async end(accountId: string, unitId: string, id: string): Promise<Affiliation> {
    const a = await this.actor(accountId, unitId);
    const row = await this.one(id, a);
    if (row.status === 'declined' || row.status === 'ended')
      throw conflict('This link has already ended');
    if (row.status !== 'active' && row.initiatedBy !== a.side) {
      throw conflict('Decline it instead of ending it');
    }
    const updated = await this.affiliations
      .findOneAndUpdate(
        { _id: row._id, status: { $in: OPEN } },
        {
          $set: {
            status: 'ended',
            open: false,
            endedAt: new Date(),
            endedBy: a.side,
            endedByAccountId: new Types.ObjectId(accountId),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This link has already ended');
    await this.record(accountId, 'affiliation.end', updated, { side: a.side, was: row.status });
    await this.syncAll(updated);
    return this.view(updated);
  }

  /** A clinic changes the title; a doctor changes what the front desk may do. Never the other's. */
  async update(accountId: string, unitId: string, id: string, body: unknown): Promise<Affiliation> {
    const a = await this.actor(accountId, unitId);
    const input = zodCheck(UpdateAffiliationRequestSchema, body);
    const row = await this.one(id, a);
    if (!OPEN.includes(row.status as (typeof OPEN)[number])) throw conflict('This link has ended');
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (input.title !== undefined) {
      if (a.side !== 'facility')
        throw AppException.forbidden('Only the hospital or clinic sets the title');
      if (input.title === null) unset.title = '';
      else set.title = input.title;
    }
    if (input.frontDesk !== undefined) {
      if (a.side !== 'doctor')
        throw AppException.forbidden('Only the doctor chooses what the front desk may do');
      set.frontDesk = input.frontDesk;
    }
    const updated = await this.affiliations
      .findOneAndUpdate(
        { _id: row._id, status: { $in: OPEN } },
        {
          ...(Object.keys(set).length ? { $set: set } : {}),
          ...(Object.keys(unset).length ? { $unset: unset } : {}),
        },
        { new: true },
      )
      .exec();
    if (!updated) throw conflict('This link has ended');
    await this.record(accountId, 'affiliation.update', updated, {
      side: a.side,
      ...(input.frontDesk !== undefined ? { frontDesk: input.frontDesk, was: row.frontDesk } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
    });
    return this.view(updated);
  }

  // ---- bookkeeping -----------------------------------------------------------------------------

  private async syncAll(row: AffiliationDocument): Promise<void> {
    await this.sync.syncDoctor(row.doctorId);
    await this.sync.syncPlace(row.placeId);
  }

  private async record(
    accountId: string,
    action: string,
    row: AffiliationDocument,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      actorUserId: accountId,
      action,
      entity: 'affiliations',
      entityId: row._id,
      after: {
        doctorId: row.doctorId.toHexString(),
        placeId: row.placeId.toHexString(),
        status: row.status,
        ...after,
      },
    });
  }

  /** For the front desk and the public page: the active links of a place. */
  activeAt(placeId: Types.ObjectId): Promise<AffiliationDocument[]> {
    return this.affiliations.find({ placeId, status: 'active' }).exec();
  }
}
