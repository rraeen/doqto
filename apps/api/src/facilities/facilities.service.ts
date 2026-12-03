import {
  PAGE_LIMIT_MAX,
  SEARCH_GROUP_MAX,
  type FacilityDoctor,
  type FacilityListItem,
  type FacilityPage,
  type FacilityProfile,
  type SearchResponse,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type FilterQuery, Model } from 'mongoose';
import { Clinic } from '../clinics/clinic.schema';
import { AffiliationDoc } from '../console-auth/affiliation.schema';
import { AppException } from '../common/http/app-exception';
import { Doctor } from '../doctors/doctor.schema';
import { toClinicView, toListItem } from '../doctors/doctor.mappers';
import { DoctorSearchService } from '../search/doctor-search.service';
import { searchTokens, wordStart } from '../search/search-text';
import { LabsService } from '../labs/labs.service';
import { Facility, type FacilityDocument } from './facility.schema';

/** Hospitals and clinics a search can reach. Phase 1 cities have tens, not thousands. */
const MAX_CANDIDATES = 500;

const encodeCursor = (offset: number) =>
  Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const { o } = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { o?: unknown };
    if (typeof o === 'number' && Number.isInteger(o) && o >= 0 && o <= MAX_CANDIDATES) return o;
  } catch {
    // fall through
  }
  throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Invalid cursor', {
    issues: [{ path: 'cursor', message: 'Invalid cursor' }],
  });
}

/**
 * The public side of a Hospital / Clinic (ADR 0009): find one, open its page, and see the doctors
 * who work there. Only listed facilities, and only doctors who are listed and have an active link.
 * Reviews are never shown here: a clinic page lists doctors, and each doctor keeps their own.
 */
@Injectable()
export class FacilitiesService {
  constructor(
    @InjectModel(Facility.name) private readonly facilities: Model<Facility>,
    @InjectModel(Clinic.name) private readonly clinics: Model<Clinic>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(AffiliationDoc.name) private readonly affiliations: Model<AffiliationDoc>,
    private readonly doctorSearch: DoctorSearchService,
    private readonly labs: LabsService,
  ) {}

  /** Facilities by city and by what was typed: the name, type, area, street, city, state or PIN. */
  async list(p: {
    city?: string;
    q?: string;
    cursor?: string;
    limit: number;
  }): Promise<FacilityPage> {
    const offset = decodeCursor(p.cursor);
    const limit = Math.min(p.limit, PAGE_LIMIT_MAX);
    const found = await this.find(p.city, p.q, MAX_CANDIDATES);
    const page = found.slice(offset, offset + limit);
    return {
      items: await this.toListItems(page),
      nextCursor: offset + limit < found.length ? encodeCursor(offset + limit) : null,
      total: found.length,
    };
  }

  /** One box, three groups: hospitals and clinics, doctors, and labs. */
  async search(p: { q: string; city?: string }): Promise<SearchResponse> {
    const [facilities, doctors, labs] = await Promise.all([
      this.find(p.city, p.q, SEARCH_GROUP_MAX).then((f) => this.toListItems(f)),
      this.doctorSearch.search({
        q: p.q,
        ...(p.city ? { city: p.city } : {}),
        radiusKm: 25,
        limit: SEARCH_GROUP_MAX,
      }),
      this.labs.list(p.city, p.q),
    ]);
    return { facilities, doctors: doctors.items, labs: labs.items.slice(0, SEARCH_GROUP_MAX) };
  }

  async profileBySlug(slug: string): Promise<FacilityProfile> {
    const f = await this.facilities.findOne({ slug, isListed: true }).exec();
    if (!f) throw AppException.notFound('Hospital or clinic not found');
    const [places, doctors, count] = await Promise.all([
      this.clinics.find({ _id: { $in: f.placeIds } }).exec(),
      this.doctorsAt(f),
      this.doctorCounts([f]),
    ]);
    const order = f.placeIds.map((id) => id.toHexString());
    places.sort((a, b) => order.indexOf(a._id.toHexString()) - order.indexOf(b._id.toHexString()));
    return {
      ...this.toItem(f, count.get(f.unitId.toHexString()) ?? 0),
      about: f.about ?? null,
      places: places.map(toClinicView),
      doctors,
    };
  }

  // ---- internals -------------------------------------------------------------------------------

  private async find(city: string | undefined, q: string | undefined, max: number) {
    const filter: FilterQuery<Facility> = { isListed: true, 'placeIds.0': { $exists: true } };
    if (city) filter.city = city.trim().toLowerCase();
    if (q) {
      filter.$and = searchTokens(q).map((t) => {
        const rx = wordStart(t);
        return {
          $or: [
            { name: rx },
            { type: rx },
            { area: rx },
            { addressLine: rx },
            { cityLabel: rx },
            { state: rx },
            { pincode: rx },
          ],
        };
      });
    }
    return this.facilities.find(filter).sort({ name: 1, _id: 1 }).limit(max).exec();
  }

  private toItem(f: FacilityDocument, doctorCount: number): FacilityListItem {
    return {
      id: f._id.toHexString(),
      slug: f.slug,
      name: f.name,
      type: f.type,
      city: f.cityLabel,
      state: f.state,
      // The area is added only when the street line does not already say it.
      addressLine:
        f.area && !f.addressLine.toLowerCase().includes(f.area.toLowerCase())
          ? `${f.addressLine}, ${f.area}`
          : f.addressLine,
      photoUrl: f.photoUrl ?? null,
      phone: f.phone ?? null,
      doctorCount,
    };
  }

  private async toListItems(rows: FacilityDocument[]): Promise<FacilityListItem[]> {
    const counts = await this.doctorCounts(rows);
    return rows.map((f) => this.toItem(f, counts.get(f.unitId.toHexString()) ?? 0));
  }

  /** Listed doctors with an active link, per facility. */
  private async doctorCounts(rows: FacilityDocument[]): Promise<Map<string, number>> {
    if (rows.length === 0) return new Map();
    const links = await this.affiliations
      .find(
        { facilityUnitId: { $in: rows.map((r) => r.unitId) }, status: 'active' },
        { doctorId: 1, facilityUnitId: 1 },
      )
      .exec();
    const listed = new Set(
      (
        await this.doctors
          .find({ _id: { $in: links.map((l) => l.doctorId) }, isListed: true }, { _id: 1 })
          .exec()
      ).map((d) => d._id.toHexString()),
    );
    const out = new Map<string, number>();
    for (const l of links) {
      if (!listed.has(l.doctorId.toHexString())) continue;
      const key = l.facilityUnitId.toHexString();
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  }

  /** The doctors at this facility, with the title the clinic gave each, A to Z. */
  private async doctorsAt(f: FacilityDocument): Promise<FacilityDoctor[]> {
    const links = await this.affiliations
      .find({ facilityUnitId: f.unitId, status: 'active' })
      .exec();
    if (links.length === 0) return [];
    const doctors = await this.doctors
      .find({ _id: { $in: links.map((l) => l.doctorId) }, isListed: true })
      .exec();
    const place = await this.clinics.find({ _id: { $in: f.placeIds } }).exec();
    const placeBy = new Map(place.map((c) => [c._id.toHexString(), c] as const));
    const titleBy = new Map(links.map((l) => [l.doctorId.toHexString(), l] as const));
    return doctors
      .map((d) => {
        const link = titleBy.get(d._id.toHexString());
        const here = link ? placeBy.get(link.placeId.toHexString()) : undefined;
        return { ...toListItem(d, here, null), title: link?.title ?? null };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
