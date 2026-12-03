import {
  MarkLabFeePaidRequestSchema,
  SetLabFeeRequestSchema,
  type AdminLabFeeDetail,
  type AdminLabFeeList,
  type LabFeeMonth,
  type LabFeeStatement,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { istDate } from '../common/time/ist';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { matchesArea, pinFrom, unrestricted, type ZoneArea } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { requireOwner, WorkspacesService } from '../console-auth/workspaces.service';
import { LabFee, LabFeeMonthRecord } from './lab-fee.schema';
import { Lab } from './lab.schema';

/** How far ahead a fee may start. */
const START_AHEAD_MONTHS = 12;

const monthNumber = (m: string): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthKey = (n: number): string =>
  `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
const thisMonth = (): string => istDate().slice(0, 7);

type FeeRow = Pick<LabFee, 'unitId' | 'amountPaise' | 'startMonth'>;
type MonthRow = Pick<
  LabFeeMonthRecord,
  'unitId' | 'month' | 'amountPaise' | 'status' | 'reference' | 'paidAt'
> & { _id: Types.ObjectId };
type LabRow = Pick<Lab, 'unitId' | 'name' | 'city' | 'cityLabel' | 'address'> & {
  _id: Types.ObjectId;
};

/**
 * The flat monthly partner fee of a lab (LB-33). Month rows are written when they are first read,
 * from the start month to the current IST month, so no job is needed. A due month is overdue once
 * it has ended. An overdue fee is only shown: suspending a lab is a separate decision by a person.
 */
@Injectable()
export class LabFeesService {
  constructor(
    @InjectModel(LabFee.name) private readonly fees: Model<LabFee>,
    @InjectModel(LabFeeMonthRecord.name) private readonly months: Model<LabFeeMonthRecord>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  // ---- Doqto finance -------------------------------------------------------------------------

  async adminList(user: PlatformUser): Promise<AdminLabFeeList> {
    const areas = await this.areasOf(user);
    const labs = (
      (await this.labs.find({}).sort({ name: 1 }).limit(1000).exec()) as LabRow[]
    ).filter((lab) => inScope(user, lab, areas));
    const unitIds = labs.map((lab) => lab.unitId);
    const fees = (await this.fees.find({ unitId: { $in: unitIds } }).exec()) as FeeRow[];
    const rows = await this.charge(fees);
    const items = labs.map((lab) => {
      const id = String(lab.unitId);
      const statement = present(
        fees.find((f) => String(f.unitId) === id) ?? null,
        rows.filter((r) => String(r.unitId) === id),
      );
      return {
        unitId: id,
        name: lab.name,
        city: lab.cityLabel,
        fee: statement.fee,
        overdueMonths: statement.overdueMonths,
        overduePaise: statement.overduePaise,
      };
    });
    items.sort((a, b) => b.overduePaise - a.overduePaise || a.name.localeCompare(b.name));
    return { currentMonth: thisMonth(), items };
  }

  async adminOne(user: PlatformUser, unitId: string): Promise<AdminLabFeeDetail> {
    return this.detail(await this.findLab(user, unitId));
  }

  /**
   * A new amount applies to this month (if unpaid) and later ones; months already past keep
   * theirs. Moving the start month later removes the unpaid months before it.
   */
  async set(user: PlatformUser, unitId: string, raw: unknown): Promise<AdminLabFeeDetail> {
    const input = zodCheck(SetLabFeeRequestSchema, raw);
    if (monthNumber(input.startMonth) > monthNumber(thisMonth()) + START_AHEAD_MONTHS) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'startMonth', message: 'Start within the next 12 months' }],
      });
    }
    const lab = await this.findLab(user, unitId);
    const old = (await this.fees.findOne({ unitId: lab.unitId }).exec()) as FeeRow | null;
    const before = old ? { amountPaise: old.amountPaise, startMonth: old.startMonth } : null;
    if (before?.amountPaise === input.amountPaise && before.startMonth === input.startMonth) {
      return this.detail(lab);
    }
    // Months already owed are written with the old amount before it changes.
    if (old) await this.charge([old]);
    await this.fees
      .findOneAndUpdate({ unitId: lab.unitId }, { $set: input }, { upsert: true, new: true })
      .exec();
    await this.months
      .deleteMany({ unitId: lab.unitId, status: 'due', month: { $lt: input.startMonth } })
      .exec();
    await this.months
      .updateMany(
        { unitId: lab.unitId, status: 'due', month: { $gte: thisMonth() } },
        { $set: { amountPaise: input.amountPaise } },
      )
      .exec();
    await this.audit.record({
      actorUserId: user.id,
      action: 'lab.fee.set',
      entity: 'labs',
      entityId: lab._id,
      before: before ?? undefined,
      after: { ...input },
    });
    return this.detail(lab);
  }

  /** The same reference again changes nothing; another reference on a paid month is a conflict. */
  async markPaid(
    user: PlatformUser,
    unitId: string,
    month: string,
    raw: unknown,
  ): Promise<AdminLabFeeDetail> {
    const { reference } = zodCheck(MarkLabFeePaidRequestSchema, raw);
    const lab = await this.findLab(user, unitId);
    const fee = (await this.fees.findOne({ unitId: lab.unitId }).exec()) as FeeRow | null;
    if (fee) await this.charge([fee]);
    const row = (await this.months.findOne({ unitId: lab.unitId, month }).exec()) as MonthRow | null;
    if (!row) throw AppException.notFound('There is no fee for this month');
    // Only a due row changes, so of two payers one writes and the other sees what was written.
    const paid = await this.months
      .findOneAndUpdate(
        { _id: row._id, status: 'due' },
        {
          $set: { status: 'paid', reference, paidAt: new Date(), paidBy: new Types.ObjectId(user.id) },
        },
        { new: true },
      )
      .exec();
    if (!paid) {
      const now = (await this.months.findOne({ _id: row._id }).exec()) as MonthRow | null;
      if (now?.reference === reference) return this.detail(lab);
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This month was already paid with another reference',
      );
    }
    await this.audit.record({
      actorUserId: user.id,
      action: 'lab.fee.paid',
      entity: 'labs',
      entityId: lab._id,
      before: { month, status: 'due' },
      after: { month, status: 'paid', reference, amountPaise: row.amountPaise },
    });
    return this.detail(lab);
  }

  // ---- The lab -------------------------------------------------------------------------------

  /** Owner only. A suspended lab can still see what it owes. */
  async forLab(accountId: string, unitId: string): Promise<LabFeeStatement> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    requireOwner(ws);
    return this.statement(new Types.ObjectId(unitId));
  }

  // ---- Shared --------------------------------------------------------------------------------

  private async statement(unitId: Types.ObjectId): Promise<LabFeeStatement> {
    const fee = (await this.fees.findOne({ unitId }).exec()) as FeeRow | null;
    const rows = fee ? await this.charge([fee]) : [];
    return present(fee, rows);
  }

  /** Writes the months that are missing up to the current one, and returns all rows of these labs. */
  private async charge(fees: FeeRow[]): Promise<MonthRow[]> {
    if (fees.length === 0) return [];
    const filter = { unitId: { $in: fees.map((f) => f.unitId) } };
    const rows = (await this.months.find(filter).exec()) as MonthRow[];
    const have = new Set(rows.map((r) => `${String(r.unitId)} ${r.month}`));
    const last = monthNumber(thisMonth());
    const missing = fees.flatMap((fee) => {
      const out: Partial<LabFeeMonthRecord>[] = [];
      for (let n = monthNumber(fee.startMonth); n <= last; n++) {
        const month = monthKey(n);
        if (have.has(`${String(fee.unitId)} ${month}`)) continue;
        out.push({ unitId: fee.unitId, month, amountPaise: fee.amountPaise, status: 'due' });
      }
      return out;
    });
    if (missing.length === 0) return rows;
    try {
      await this.months.insertMany(missing, { ordered: false });
    } catch (e) {
      // Another reader wrote the same month first: the unique index keeps one.
      if ((e as { code?: unknown }).code !== 11000) throw e;
    }
    return (await this.months.find(filter).exec()) as MonthRow[];
  }

  private async detail(lab: LabRow): Promise<AdminLabFeeDetail> {
    return {
      unitId: String(lab.unitId),
      name: lab.name,
      city: lab.cityLabel,
      ...(await this.statement(lab.unitId)),
    };
  }

  private async findLab(user: PlatformUser, unitId: string): Promise<LabRow> {
    const lab = isValidObjectId(unitId)
      ? ((await this.labs.findOne({ unitId: new Types.ObjectId(unitId) }).exec()) as LabRow | null)
      : null;
    if (!lab || !inScope(user, lab, await this.areasOf(user))) {
      throw AppException.notFound('Lab not found');
    }
    return lab;
  }

  private async areasOf(user: PlatformUser): Promise<ZoneArea[]> {
    if (unrestricted(user) || !this.scope) return [];
    return this.scope.areas(user);
  }
}

/** The zone rule of ZN-03: a limited person sees the labs of their zones, or named for them. */
function inScope(user: PlatformUser, lab: LabRow, areas: ZoneArea[]): boolean {
  return matchesArea(
    user,
    { unitId: String(lab.unitId), city: lab.city, pincode: pinFrom({ address: lab.address }) },
    areas,
  );
}

function present(fee: FeeRow | null, rows: MonthRow[]): LabFeeStatement {
  const currentMonth = thisMonth();
  const months: LabFeeMonth[] = [...rows]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((r) => ({
      month: r.month,
      amountPaise: r.amountPaise,
      status: r.status,
      overdue: r.status === 'due' && r.month < currentMonth,
      reference: r.reference ?? null,
      paidAt: r.paidAt ? r.paidAt.toISOString() : null,
    }));
  const overdue = months.filter((m) => m.overdue);
  return {
    fee: fee ? { amountPaise: fee.amountPaise, startMonth: fee.startMonth } : null,
    currentMonth,
    months,
    overdueMonths: overdue.length,
    overduePaise: overdue.reduce((sum, m) => sum + m.amountPaise, 0),
  };
}
