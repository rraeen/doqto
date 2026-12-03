import { LabNumbersSchema, type LabNumbers, type LabNumbersZoneRow } from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type FilterQuery } from 'mongoose';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { pinFrom, unrestricted, zoneIdForPincode } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { Zone } from '../zones/zone.schema';
import { labInScope } from './lab-admin-bookings.service';
import { Lab, LabBooking } from './lab.schema';

/** A booking reduced to the fields a number may use. */
interface NumbersSource {
  unitId: { toString(): string };
  status: string;
  statusHistory?: { status: string; at: Date }[];
}

interface Tally {
  bookings: number;
  expired: number;
  answerMinutes: number[];
}

const emptyTally = (): Tally => ({ bookings: 0, expired: 0, answerMinutes: [] });

/** An online booking reaches the lab only once it is paid and becomes `requested`. */
function reachedLab(b: NumbersSource): boolean {
  const seen = [b.status, ...(b.statusHistory ?? []).map((h) => h.status)];
  return seen.includes('requested') || !seen.includes('payment_pending');
}

/** Minutes from each request to the lab's yes or no. A moved booking starts a new wait. */
function answerTimes(b: NumbersSource): number[] {
  const out: number[] = [];
  let asked: number | null = null;
  for (const step of b.statusHistory ?? []) {
    const at = new Date(step.at).getTime();
    if (step.status === 'requested') {
      asked = at;
      continue;
    }
    if (asked !== null && (step.status === 'accepted' || step.status === 'rejected')) {
      if (at >= asked) out.push((at - asked) / 60_000);
    }
    asked = null;
  }
  return out;
}

function add(into: Tally, from: Tally): void {
  into.bookings += from.bookings;
  into.expired += from.expired;
  into.answerMinutes.push(...from.answerMinutes);
}

function figures(t: Tally): Omit<LabNumbersZoneRow, 'zoneId' | 'zoneName'> {
  const answered = t.answerMinutes.length;
  return {
    bookingCount: t.bookings,
    averageAnswerMinutes: answered
      ? Math.round(t.answerMinutes.reduce((n, v) => n + v, 0) / answered)
      : null,
    expiredCount: t.expired,
    expiredPercent: t.bookings ? Math.round((t.expired * 100) / t.bookings) : null,
  };
}

/**
 * Bookings, time to answer and expired share, by lab and by zone (LB-24). A person limited to
 * zones sees only their labs (`labInScope`). No patient or test field is ever read.
 */
@Injectable()
export class LabNumbersService {
  constructor(
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(Zone.name) private readonly zones: Model<Zone>,
    private readonly scope: PlatformScopeService,
  ) {}

  async read(viewer: PlatformUser): Promise<LabNumbers> {
    const [allLabs, zoneDocs] = await Promise.all([
      this.labs.find({}).select('unitId name address').lean().exec(),
      this.zones.find({}).select('name pincodes').lean().exec(),
    ]);
    let labs = allLabs;
    const filter: FilterQuery<LabBooking> = {};
    if (!unrestricted(viewer)) {
      const areas = await this.scope.areas(viewer);
      labs = allLabs.filter((l) => labInScope(viewer, String(l.unitId), l, areas));
      filter.unitId = { $in: labs.map((l) => l.unitId) };
    }

    const rows = (await this.bookings
      .find(filter)
      .select('unitId status statusHistory.status statusHistory.at')
      .lean()
      .exec()) as unknown as NumbersSource[];
    const byLab = new Map<string, Tally>();
    for (const row of rows) {
      if (!reachedLab(row)) continue;
      const tally = byLab.get(String(row.unitId)) ?? emptyTally();
      add(tally, {
        bookings: 1,
        expired: row.status === 'expired' ? 1 : 0,
        answerMinutes: answerTimes(row),
      });
      byLab.set(String(row.unitId), tally);
    }

    const zones = zoneDocs.map((z) => ({
      id: String(z._id),
      name: z.name,
      pincodes: z.pincodes ?? [],
    }));
    const byZone = new Map<string, { name: string; tally: Tally }>();
    const labRows = [...labs]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => {
        // A lab has no zone of its own: the same address PIN that `labInScope` uses.
        const zoneId = zoneIdForPincode(pinFrom({ address: l.address }) ?? '', zones) ?? 'none';
        const zoneName = zones.find((z) => z.id === zoneId)?.name ?? '';
        const tally = byLab.get(String(l.unitId)) ?? emptyTally();
        const zone = byZone.get(zoneId) ?? { name: zoneName, tally: emptyTally() };
        add(zone.tally, tally);
        byZone.set(zoneId, zone);
        return { unitId: String(l.unitId), labName: l.name, zoneId, zoneName, ...figures(tally) };
      });

    return LabNumbersSchema.parse({
      labs: labRows,
      zones: [...byZone.entries()]
        .sort((a, b) => a[1].name.localeCompare(b[1].name))
        .map(([zoneId, z]) => ({ zoneId, zoneName: z.name, ...figures(z.tally) })),
    });
  }
}
