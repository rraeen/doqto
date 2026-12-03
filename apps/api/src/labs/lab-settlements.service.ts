import {
  AdminLabSettlementsQuerySchema,
  GenerateAllLabSettlementsRequestSchema,
  GenerateLabSettlementRequestSchema,
  LAB_SETTLEMENT_EXPORT_COLUMNS,
  MarkLabSettlementPaidRequestSchema,
  SetLabCommissionRequestSchema,
  type AdminLabPayoutList,
  type AdminLabSettlement,
  type AdminLabSettlementDetail,
  type AdminLabSettlementList,
  type GenerateAllLabSettlementsResult,
  type LabCommission,
  type LabSettlement,
  type LabSettlementDetail,
  type LabSettlementLine,
  type LabSettlementList,
  type LabSettlementResult,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { requireOwner, WorkspacesService } from '../console-auth/workspaces.service';
import { toCsv } from '../pharmacy/pharmacy-csv';
import { istDay, shopCodeOf } from '../pharmacy/pharmacy-invoice-math';
import { labInScope } from './lab-admin-bookings.service';
import { LabCommissionChange, LabLedgerEntry, LabSettlementRecord } from './lab-ledger.schema';
import { LabLedgerService } from './lab-ledger.service';
import { Lab } from './lab.schema';

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The instant an IST day starts. */
const startOf = (day: string): Date => new Date(`${day}T00:00:00+05:30`);
const money = (paise: number): string => (paise / 100).toFixed(2);
const nz = (n: number): number => (n === 0 ? 0 : n);
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;

type Stored = LabSettlementRecord & { _id: Types.ObjectId };
type LabRow = Pick<Lab, 'unitId' | 'name' | 'cityLabel' | 'address'> & { _id: Types.ObjectId };

/**
 * Lab statements, payouts and commission (LB-37), the pharmacy settlement design (PH-62). A run
 * first sweeps the lab's ledger (so old or missed payments are in), reserves the statement (one per
 * lab and period end), then claims the lab's payable unsettled entries one at a time with a
 * conditional update, so two runs never take the same entry. A run that would be negative releases
 * its entries and the amount waits (carried forward). Only online payments are ever paid out; the
 * monthly partner fee (`LabFeesService`) is a separate account and is never netted here.
 */
@Injectable()
export class LabSettlementsService {
  constructor(
    @InjectModel(LabSettlementRecord.name) private readonly statements: Model<LabSettlementRecord>,
    @InjectModel(LabLedgerEntry.name) private readonly ledger: Model<LabLedgerEntry>,
    @InjectModel(LabCommissionChange.name)
    private readonly commissions: Model<LabCommissionChange>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly ledgerService: LabLedgerService,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  // ---- Commission (fees.manage) ----------------------------------------------------------------

  async commission(viewer: PlatformUser, unitId: string): Promise<LabCommission> {
    const lab = await this.findLab(viewer, unitId);
    const rows = await this.commissions
      .find({ unitId: lab.unitId })
      .sort({ at: -1, _id: -1 })
      .limit(200)
      .lean()
      .exec();
    const ids = [...new Set(rows.map((r) => r.changedBy.toHexString()))];
    const people = ids.length
      ? await this.accounts.find({ _id: { $in: ids } }, { name: 1 }).lean().exec()
      : [];
    const names = new Map(people.map((a) => [a._id.toHexString(), a.name]));
    return {
      unitId: lab.unitId.toHexString(),
      percent: await this.ledgerService.percentAt(lab.unitId),
      items: rows.map((r) => ({
        percent: r.percent,
        previousPercent: r.previousPercent,
        at: r.at.toISOString(),
        changedByName: names.get(r.changedBy.toHexString()) ?? null,
        reason: r.reason,
      })),
    };
  }

  /** Applies to payments made from now on; earlier payments keep the percent they were made at. */
  async setCommission(admin: PlatformUser, unitId: string, raw: unknown): Promise<LabCommission> {
    const { percent, reason } = zodCheck(SetLabCommissionRequestSchema, raw);
    const lab = await this.findLab(admin, unitId);
    const previous = await this.ledgerService.percentAt(lab.unitId);
    if (previous !== percent) {
      await this.commissions.create({
        unitId: lab.unitId,
        percent,
        previousPercent: previous,
        at: new Date(),
        changedBy: new Types.ObjectId(admin.id),
        reason,
      });
      await this.audit.record({
        actorUserId: admin.id,
        action: 'lab.commission_set',
        entity: 'labs',
        entityId: lab._id,
        before: { percent: previous },
        after: { percent, unitId, reason },
      });
    }
    return this.commission(admin, unitId);
  }

  // ---- Generating --------------------------------------------------------------------------------

  async generate(admin: PlatformUser, raw: unknown): Promise<LabSettlementResult> {
    const { unitId, periodTo } = zodCheck(GenerateLabSettlementRequestSchema, raw);
    const lab = await this.findLab(admin, unitId);
    await this.ledgerService.sweep(lab.unitId);
    return this.generateFor(admin, lab.unitId, lab.name, periodTo);
  }

  async generateAll(admin: PlatformUser, raw: unknown): Promise<GenerateAllLabSettlementsResult> {
    const { periodTo } = zodCheck(GenerateAllLabSettlementsRequestSchema, raw);
    const labs = await this.visibleLabs(admin);
    const out: GenerateAllLabSettlementsResult = {
      periodTo,
      created: 0,
      exists: 0,
      nothing: 0,
      carriedForward: 0,
      items: [],
    };
    for (const lab of labs) {
      await this.ledgerService.sweep(lab.unitId);
      const r = await this.generateFor(admin, lab.unitId, lab.name, periodTo);
      if (r.status === 'created') out.created += 1;
      else if (r.status === 'exists') out.exists += 1;
      else if (r.status === 'carried_forward') out.carriedForward += 1;
      else out.nothing += 1;
      if (r.status !== 'nothing') out.items.push(r);
    }
    return out;
  }

  private async generateFor(
    admin: PlatformUser,
    unitId: Types.ObjectId,
    labName: string,
    periodTo: string,
  ): Promise<LabSettlementResult> {
    const result = (
      status: LabSettlementResult['status'],
      settlement: AdminLabSettlement | null,
      netPaise: number,
    ): LabSettlementResult => ({ unitId: unitId.toHexString(), labName, status, settlement, netPaise });
    const existingResult = (row: Stored | null) =>
      result('exists', row?.sealedAt ? this.toAdmin(row, labName) : null, 0);

    const existing = (await this.statements.findOne({ unitId, periodTo }).lean().exec()) as Stored | null;
    if (existing) return existingResult(existing);

    const end = startOf(addDays(periodTo, 1));
    const eligible: FilterQuery<LabLedgerEntry> = {
      unitId,
      eligibleAt: { $ne: null, $lt: end },
      settlementId: null,
    };
    if ((await this.ledger.countDocuments(eligible).exec()) === 0) return result('nothing', null, 0);

    const id = new Types.ObjectId();
    const number = `LS/${shopCodeOf(unitId.toHexString())}/${periodTo}`;
    try {
      await this.statements.create({
        _id: id,
        unitId,
        number,
        periodFrom: periodTo,
        periodTo,
        status: 'pending',
        generatedBy: new Types.ObjectId(admin.id),
        generatedAt: new Date(),
        sealedAt: null,
      });
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return existingResult(
        (await this.statements.findOne({ unitId, periodTo }).lean().exec()) as Stored | null,
      );
    }

    try {
      const ids = (await this.ledger.find(eligible, { _id: 1 }).lean().exec()).map((d) => d._id);
      const claimedIds: Types.ObjectId[] = [];
      for (const entryId of ids) {
        const r = await this.ledger
          .updateOne({ _id: entryId, settlementId: null }, { $set: { settlementId: id } })
          .exec();
        if (r.modifiedCount === 1) claimedIds.push(entryId);
      }
      const entries = await this.ledger.find({ settlementId: id }).lean().exec();
      if (entries.length === 0) {
        await this.statements.deleteOne({ _id: id }).exec();
        return result('nothing', null, 0);
      }

      let gross = 0;
      let commission = 0;
      let refunds = 0;
      for (const e of entries) {
        commission += e.commissionPaise;
        if (e.type === 'payment') gross += e.amountPaise;
        // A refund's commission share comes back through `commission` above.
        else refunds -= e.amountPaise;
      }
      const net = entries.reduce((n, e) => n + e.labPaise, 0);

      if (net < 0) {
        await this.ledger.updateMany({ settlementId: id }, { $set: { settlementId: null } }).exec();
        await this.statements.deleteOne({ _id: id }).exec();
        return result('carried_forward', null, nz(net));
      }

      const previous = await this.statements
        .findOne({ unitId, periodTo: { $lt: periodTo }, sealedAt: { $ne: null } })
        .sort({ periodTo: -1 })
        .lean()
        .exec();
      const earliest = entries.reduce(
        (m, e) => (e.eligibleAt && e.eligibleAt < m ? e.eligibleAt : m),
        entries[0]!.eligibleAt ?? new Date(),
      );
      const from = previous ? addDays(previous.periodTo, 1) : istDay(earliest);
      const bookingCount = new Set(
        entries.filter((e) => e.type === 'payment').map((e) => e.bookingId.toHexString()),
      ).size;
      const sealed = await this.statements
        .findOneAndUpdate(
          { _id: id },
          {
            $set: {
              periodFrom: from > periodTo ? periodTo : from,
              grossPaise: gross,
              commissionPaise: nz(commission),
              refundsPaise: nz(refunds),
              netPaise: nz(net),
              bookingCount,
              entryIds: claimedIds,
              sealedAt: new Date(),
            },
          },
          { new: true },
        )
        .lean()
        .exec();
      await this.audit.record({
        actorUserId: admin.id,
        action: 'lab.settlement_generated',
        entity: 'labSettlements',
        entityId: id,
        after: { number, unitId: unitId.toHexString(), netPaise: nz(net) },
      });
      return result('created', this.toAdmin(sealed as Stored, labName), nz(net));
    } catch (e) {
      await this.ledger.updateMany({ settlementId: id }, { $set: { settlementId: null } }).exec();
      await this.statements.deleteOne({ _id: id, sealedAt: null }).exec();
      throw e;
    }
  }

  // ---- Admin reads and payout --------------------------------------------------------------------

  /** Every lab in the caller's zones with its balances and commission. */
  async adminLabs(viewer: PlatformUser): Promise<AdminLabPayoutList> {
    const labs = await this.visibleLabs(viewer);
    const items = [];
    for (const lab of labs) {
      items.push({
        unitId: lab.unitId.toHexString(),
        name: lab.name,
        city: lab.cityLabel,
        ...(await this.ledgerService.balances(lab.unitId)),
        commissionPercent: await this.ledgerService.percentAt(lab.unitId),
      });
    }
    return { items };
  }

  async adminList(raw: unknown, viewer: PlatformUser): Promise<AdminLabSettlementList> {
    const q = zodCheck(AdminLabSettlementsQuerySchema, raw ?? {});
    const offset = decodeOffset(q.cursor);
    const filter = await this.scopedFilter(q, viewer);
    const [rows, total] = await Promise.all([
      this.statements
        .find(filter)
        .sort({ periodTo: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .lean()
        .exec(),
      this.statements.countDocuments(filter).exec(),
    ]);
    const page = rows.slice(0, q.limit) as Stored[];
    const names = await this.labNames(page.map((r) => r.unitId));
    return {
      items: page.map((r) => this.toAdmin(r, names.get(r.unitId.toHexString()) ?? 'Lab')),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async adminOne(id: string, viewer: PlatformUser): Promise<AdminLabSettlementDetail> {
    const row = await this.findSealed(id);
    if (!(await this.allowsUnit(viewer, row.unitId))) throw AppException.notFound('Statement not found');
    const names = await this.labNames([row.unitId]);
    return {
      ...this.toAdmin(row, names.get(row.unitId.toHexString()) ?? 'Lab'),
      lines: await this.lines(row._id),
    };
  }

  async markPaid(admin: PlatformUser, id: string, raw: unknown): Promise<AdminLabSettlementDetail> {
    const { reference } = zodCheck(MarkLabSettlementPaidRequestSchema, raw);
    const row = await this.findSealed(id);
    if (!(await this.allowsUnit(admin, row.unitId))) throw AppException.notFound('Statement not found');
    if (row.status === 'paid') {
      if (row.reference === reference) return this.adminOne(id, admin);
      throw conflict('This statement was already paid with another reference');
    }
    try {
      const paid = await this.statements
        .findOneAndUpdate(
          { _id: row._id, status: 'pending' },
          {
            $set: {
              status: 'paid',
              paidAt: new Date(),
              reference,
              paidBy: new Types.ObjectId(admin.id),
            },
          },
          { new: true },
        )
        .lean()
        .exec();
      if (!paid) {
        const now = await this.findSealed(id);
        if (now.reference === reference) return this.adminOne(id, admin);
        throw conflict('This statement was already paid with another reference');
      }
    } catch (e) {
      if (isDuplicate(e)) throw conflict('This payout reference is used by another statement');
      throw e;
    }
    await this.audit.record({
      actorUserId: admin.id,
      action: 'lab.settlement_paid',
      entity: 'labSettlements',
      entityId: row._id,
      before: { status: 'pending' },
      after: { status: 'paid', number: row.number, reference, netPaise: row.netPaise },
    });
    return this.adminOne(id, admin);
  }

  /** The payout file: pending statements unless another status is asked for. */
  async adminCsv(raw: unknown, viewer: PlatformUser): Promise<{ csv: string; filename: string }> {
    const q = zodCheck(AdminLabSettlementsQuerySchema, raw ?? {});
    const filter = await this.scopedFilter({ ...q, status: q.status ?? 'pending' }, viewer);
    const rows = (await this.statements
      .find(filter)
      .sort({ periodTo: -1, _id: -1 })
      .limit(5000)
      .lean()
      .exec()) as Stored[];
    const names = await this.labNames(rows.map((r) => r.unitId));
    const csv = toCsv([
      [...LAB_SETTLEMENT_EXPORT_COLUMNS],
      ...rows.map((r) => [
        r.number,
        names.get(r.unitId.toHexString()) ?? 'Lab',
        r.periodFrom,
        r.periodTo,
        r.bookingCount,
        money(r.grossPaise),
        money(r.commissionPaise),
        money(r.refundsPaise),
        money(r.netPaise),
        r.status,
        r.reference ?? '',
      ]),
    ]);
    return { csv, filename: `lab-settlements-${istDay(new Date())}.csv` };
  }

  // ---- The lab (owner only, read only) ------------------------------------------------------------

  async labList(accountId: string, unitId: string, raw: unknown): Promise<LabSettlementList> {
    await this.ownerOf(accountId, unitId);
    const q = zodCheck(AdminLabSettlementsQuerySchema.pick({ cursor: true, limit: true }), raw ?? {});
    const unit = new Types.ObjectId(unitId);
    const offset = decodeOffset(q.cursor);
    const rows = (await this.statements
      .find({ unitId: unit, sealedAt: { $ne: null } })
      .sort({ periodTo: -1, _id: -1 })
      .skip(offset)
      .limit(q.limit + 1)
      .lean()
      .exec()) as Stored[];
    return {
      items: rows.slice(0, q.limit).map((r) => this.toLab(r)),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      ...(await this.ledgerService.balances(unit)),
      commissionPercent: await this.ledgerService.percentAt(unit),
    };
  }

  async labOne(accountId: string, unitId: string, id: string): Promise<LabSettlementDetail> {
    await this.ownerOf(accountId, unitId);
    const row = await this.findSealed(id, new Types.ObjectId(unitId));
    return { ...this.toLab(row), lines: await this.lines(row._id) };
  }

  // ---- Helpers ---------------------------------------------------------------------------------

  private async ownerOf(accountId: string, unitId: string): Promise<void> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    requireOwner(ws);
  }

  private async visibleLabs(viewer: PlatformUser): Promise<LabRow[]> {
    const all = (await this.labs
      .find({}, { unitId: 1, name: 1, cityLabel: 1, address: 1 })
      .sort({ name: 1 })
      .limit(5000)
      .lean()
      .exec()) as LabRow[];
    if (unrestricted(viewer)) return all;
    // A limited person with no scope service sees nothing: never fall back to everything.
    if (!this.scope) return [];
    const areas = await this.scope.areas(viewer);
    return all.filter((l) => labInScope(viewer, l.unitId.toHexString(), l as never, areas));
  }

  private async findLab(viewer: PlatformUser, unitId: string): Promise<LabRow> {
    const lab = isValidObjectId(unitId)
      ? ((await this.labs.findOne({ unitId: new Types.ObjectId(unitId) }).lean().exec()) as LabRow | null)
      : null;
    if (!lab || !(await this.allowsUnit(viewer, lab.unitId, lab))) {
      throw AppException.notFound('Lab not found');
    }
    return lab;
  }

  private async allowsUnit(
    viewer: PlatformUser,
    unitId: Types.ObjectId,
    known?: LabRow,
  ): Promise<boolean> {
    if (unrestricted(viewer)) return true;
    if (!this.scope) return false;
    const lab = known ?? ((await this.labs.findOne({ unitId }).lean().exec()) as LabRow | null);
    return labInScope(viewer, unitId.toHexString(), lab as never, await this.scope.areas(viewer));
  }

  private async scopedFilter(
    q: { status?: string; unitId?: string; from?: string; to?: string },
    viewer: PlatformUser,
  ): Promise<FilterQuery<LabSettlementRecord>> {
    const f: FilterQuery<LabSettlementRecord> = { sealedAt: { $ne: null } };
    if (q.status) f.status = q.status;
    if (q.from || q.to) {
      f.periodTo = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    }
    if (unrestricted(viewer)) {
      if (q.unitId) f.unitId = new Types.ObjectId(q.unitId);
      return f;
    }
    const mine = (await this.visibleLabs(viewer)).map((l) => l.unitId);
    f.unitId = { $in: q.unitId ? mine.filter((u) => u.equals(q.unitId!)) : mine };
    return f;
  }

  private async findSealed(id: string, unitId?: Types.ObjectId): Promise<Stored> {
    const row = isValidObjectId(id)
      ? await this.statements
          .findOne({ _id: id, sealedAt: { $ne: null }, ...(unitId ? { unitId } : {}) })
          .lean()
          .exec()
      : null;
    if (!row) throw AppException.notFound('Statement not found');
    return row as Stored;
  }

  private async labNames(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.labs.find({ unitId: { $in: ids } }, { unitId: 1, name: 1 }).lean().exec();
    return new Map(rows.map((l) => [l.unitId.toHexString(), l.name]));
  }

  private async lines(settlementId: Types.ObjectId): Promise<LabSettlementLine[]> {
    const rows = await this.ledger
      .find({ settlementId })
      .sort({ at: 1, bookingCode: 1, type: 1 })
      .lean()
      .exec();
    return rows.map((e) => ({
      bookingCode: e.bookingCode,
      type: e.type,
      amountPaise: e.amountPaise,
      commissionPaise: e.commissionPaise,
      labPaise: e.labPaise,
      at: e.at.toISOString(),
    }));
  }

  private toAdmin(row: Stored, labName: string): AdminLabSettlement {
    return { ...this.toLab(row), unitId: row.unitId.toHexString(), labName };
  }

  private toLab(row: Stored): LabSettlement {
    return {
      id: row._id.toHexString(),
      number: row.number,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      status: row.status,
      grossPaise: row.grossPaise,
      commissionPaise: row.commissionPaise,
      refundsPaise: row.refundsPaise,
      netPaise: row.netPaise,
      bookingCount: row.bookingCount,
      generatedAt: row.generatedAt.toISOString(),
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      reference: row.reference,
    };
  }
}
