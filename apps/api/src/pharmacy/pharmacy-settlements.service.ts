import {
  AdminPharmacySettlementsQuerySchema,
  GenerateAllPharmacySettlementsRequestSchema,
  GeneratePharmacySettlementRequestSchema,
  MarkPharmacySettlementPaidRequestSchema,
  PHARMACY_SETTLEMENT_EXPORT_COLUMNS,
  type AdminPharmacySettlement,
  type AdminPharmacySettlementDetail,
  type AdminPharmacySettlementList,
  type GenerateAllPharmacySettlementsResult,
  type PharmacySettlement,
  type PharmacySettlementDetail,
  type PharmacySettlementLine,
  type PharmacySettlementList,
  type PharmacySettlementResult,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { toCsv } from './pharmacy-csv';
import { istDay, shopCodeOf } from './pharmacy-invoice-math';
import { PharmacyLedgerEntry } from './pharmacy-ledger.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { pharmacyScope } from './pharmacy-scope';
import { PharmacySettlementRecord } from './pharmacy-settlement.schema';
import { PharmacyShop } from './pharmacy.schema';

/**
 * Whether the delivery fee is paid to the shop. The owner has not decided: until then it is shown
 * on the statement (`deliveryFeesPaise`) and left out of every net. This is the one place to change.
 */
export const SETTLEMENT_DELIVERY_FEE_IN_NET = false;

/** The shop's own settlements are the owner's: `settlements` is in `PHARMACY_OWNER_ONLY_PERMISSIONS`. */
const SETTLEMENTS_NEED = ['settlements'] as const;

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The instant an IST day starts. */
const startOf = (day: string): Date => new Date(`${day}T00:00:00+05:30`);
const money = (paise: number): string => (paise / 100).toFixed(2);
const nz = (n: number): number => (n === 0 ? 0 : n);
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;

type Stored = PharmacySettlementRecord & { _id: Types.ObjectId };

/**
 * Settlement statements (PH-62). Doqto collects the money and pays the shop after delivery (D4).
 * A run reserves the statement (one per shop and period end, a unique index), then claims the
 * shop's eligible unsettled ledger entries one document at a time with a conditional update
 * (`settlementId: null` to the statement id), so two runs never take the same entry. The totals
 * are the sums of exactly the entries claimed. A refund processed after a statement was settled is
 * an unsettled entry of the next run: a deduction there. When a run would be negative the entries
 * are released and the amount waits (carried forward), shown in `payableNowPaise`, never dropped.
 */
@Injectable()
export class PharmacySettlementsService {
  constructor(
    @InjectModel(PharmacySettlementRecord.name)
    private readonly statements: Model<PharmacySettlementRecord>,
    @InjectModel(PharmacyLedgerEntry.name) private readonly ledger: Model<PharmacyLedgerEntry>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    private readonly ledgerService: PharmacyLedgerService,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  // ---- Generating ----------------------------------------------------------------------------

  async generate(admin: PlatformUser, raw: unknown): Promise<PharmacySettlementResult> {
    const { unitId, periodTo } = zodCheck(GeneratePharmacySettlementRequestSchema, raw);
    if (!(await this.allowsUnit(admin, unitId))) throw AppException.notFound('Pharmacy not found');
    const shop = await this.shops
      .findOne({ unitId: new Types.ObjectId(unitId) })
      .lean()
      .exec();
    if (!shop) throw AppException.notFound('Pharmacy not found');
    return this.generateFor(admin, shop.unitId, shop.name, periodTo);
  }

  async generateAll(
    admin: PlatformUser,
    raw: unknown,
  ): Promise<GenerateAllPharmacySettlementsResult> {
    const { periodTo } = zodCheck(GenerateAllPharmacySettlementsRequestSchema, raw);
    const end = startOf(addDays(periodTo, 1));
    const unitIds = (await this.ledger.distinct('unitId', {
      eligibleAt: { $ne: null, $lt: end },
      settlementId: null,
    })) as Types.ObjectId[];
    const out: GenerateAllPharmacySettlementsResult = {
      periodTo,
      created: 0,
      exists: 0,
      nothing: 0,
      carriedForward: 0,
      items: [],
    };
    // A person limited to some shops only generates (and reads back) those shops' statements.
    const limited = await this.unitLimit(admin);
    const mine = limited ? unitIds.filter((u) => limited.some((l) => l.equals(u))) : unitIds;
    for (const unitId of mine) {
      const shop = await this.shops.findOne({ unitId }, { name: 1 }).lean().exec();
      const r = await this.generateFor(admin, unitId, shop?.name ?? 'Pharmacy', periodTo);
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
    shopName: string,
    periodTo: string,
  ): Promise<PharmacySettlementResult> {
    const result = (
      status: PharmacySettlementResult['status'],
      settlement: AdminPharmacySettlement | null,
      netPaise: number,
    ): PharmacySettlementResult => ({
      unitId: unitId.toHexString(),
      shopName,
      status,
      settlement,
      netPaise,
    });
    const existingResult = (row: Stored | null) =>
      result('exists', row?.sealedAt ? this.toAdmin(row, shopName) : null, 0);

    const existing = (await this.statements
      .findOne({ unitId, periodTo })
      .lean()
      .exec()) as Stored | null;
    if (existing) return existingResult(existing);

    const end = startOf(addDays(periodTo, 1));
    const eligible: FilterQuery<PharmacyLedgerEntry> = {
      unitId,
      eligibleAt: { $ne: null, $lt: end },
      settlementId: null,
    };
    if ((await this.ledger.countDocuments(eligible).exec()) === 0)
      return result('nothing', null, 0);

    const id = new Types.ObjectId();
    const number = `ST/${shopCodeOf(unitId.toHexString())}/${periodTo}`;
    try {
      // Reserves the period: a second run for it stops here.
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
      // Each entry is taken by exactly one run: the update only matches while it is unsettled.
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
      let fees = 0;
      for (const e of entries) {
        const feePart = e.meta?.feePaise ?? 0;
        if (e.type === 'sale') gross += e.amountPaise;
        else if (e.type === 'commission') commission -= e.amountPaise;
        else if (e.type === 'delivery_fee') fees += e.amountPaise;
        else {
          // The part of a refund that is the delivery fee is not the shop's to give back.
          refunds -= e.amountPaise + feePart;
          fees -= feePart;
        }
      }
      const net = gross - commission - refunds + (SETTLEMENT_DELIVERY_FEE_IN_NET ? fees : 0);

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
      const orderCount = new Set(
        entries.filter((e) => e.type === 'sale').map((e) => e.orderId.toHexString()),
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
              deliveryFeesPaise: nz(fees),
              netPaise: nz(net),
              orderCount,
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
        action: 'pharmacy.settlement_generated',
        entity: 'pharmacySettlement',
        entityId: id,
        after: { number, unitId: unitId.toHexString(), netPaise: nz(net) },
      });
      return result('created', this.toAdmin(sealed as Stored, shopName), nz(net));
    } catch (e) {
      // Give everything back so the next run starts clean.
      await this.ledger.updateMany({ settlementId: id }, { $set: { settlementId: null } }).exec();
      await this.statements.deleteOne({ _id: id, sealedAt: null }).exec();
      throw e;
    }
  }

  // ---- Admin reads and payout ----------------------------------------------------------------

  async adminList(raw: unknown, viewer?: PlatformUser): Promise<AdminPharmacySettlementList> {
    const q = zodCheck(AdminPharmacySettlementsQuerySchema, raw);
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
    const names = await this.shopNames(page.map((r) => r.unitId));
    return {
      items: page.map((r) => this.toAdmin(r, names.get(r.unitId.toHexString()) ?? 'Pharmacy')),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async adminOne(id: string, viewer?: PlatformUser): Promise<AdminPharmacySettlementDetail> {
    const row = await this.findSealed(id);
    if (!(await this.allowsUnit(viewer, row.unitId.toHexString())))
      throw AppException.notFound('Statement not found');
    const names = await this.shopNames([row.unitId]);
    return {
      ...this.toAdmin(row, names.get(row.unitId.toHexString()) ?? 'Pharmacy'),
      lines: await this.lines(row._id),
    };
  }

  async markPaid(
    admin: PlatformUser,
    id: string,
    raw: unknown,
  ): Promise<AdminPharmacySettlementDetail> {
    const { reference } = zodCheck(MarkPharmacySettlementPaidRequestSchema, raw);
    const row = await this.findSealed(id);
    if (!(await this.allowsUnit(admin, row.unitId.toHexString())))
      throw AppException.notFound('Statement not found');
    if (row.status === 'paid') {
      if (row.reference === reference) return this.adminOne(id);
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
        // Lost a race with another payer: the same reference is a repeat, anything else a conflict.
        const now = await this.findSealed(id);
        if (now.reference === reference) return this.adminOne(id);
        throw conflict('This statement was already paid with another reference');
      }
    } catch (e) {
      if (isDuplicate(e)) throw conflict('This payout reference is used by another statement');
      throw e;
    }
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.settlement_paid',
      entity: 'pharmacySettlement',
      entityId: row._id,
      before: { status: 'pending' },
      after: { status: 'paid', number: row.number, reference, netPaise: row.netPaise },
    });
    return this.adminOne(id);
  }

  /** The bank file: pending statements unless another status is asked for. */
  async adminCsv(raw: unknown, viewer?: PlatformUser): Promise<{ csv: string; filename: string }> {
    const q = zodCheck(AdminPharmacySettlementsQuerySchema, raw);
    const filter = await this.scopedFilter({ ...q, status: q.status ?? 'pending' }, viewer);
    const rows = (await this.statements
      .find(filter)
      .sort({ periodTo: -1, _id: -1 })
      .limit(5000)
      .lean()
      .exec()) as Stored[];
    const names = await this.shopNames(rows.map((r) => r.unitId));
    const csv = toCsv([
      [...PHARMACY_SETTLEMENT_EXPORT_COLUMNS],
      ...rows.map((r) => [
        r.number,
        names.get(r.unitId.toHexString()) ?? 'Pharmacy',
        r.periodFrom,
        r.periodTo,
        r.orderCount,
        money(r.grossPaise),
        money(r.commissionPaise),
        money(r.refundsPaise),
        money(r.netPaise),
        r.status,
        r.reference ?? '',
      ]),
    ]);
    return { csv, filename: `pharmacy-settlements-${istDay(new Date())}.csv` };
  }

  // ---- The shop (owner only) -----------------------------------------------------------------

  async shopList(accountId: string, unitId: string, raw: unknown): Promise<PharmacySettlementList> {
    await pharmacyScope(this.workspaces, accountId, unitId, SETTLEMENTS_NEED);
    const q = zodCheck(
      AdminPharmacySettlementsQuerySchema.pick({ cursor: true, limit: true }),
      raw,
    );
    const unit = new Types.ObjectId(unitId);
    const offset = decodeOffset(q.cursor);
    const rows = (await this.statements
      .find({ unitId: unit, sealedAt: { $ne: null } })
      .sort({ periodTo: -1, _id: -1 })
      .skip(offset)
      .limit(q.limit + 1)
      .lean()
      .exec()) as Stored[];
    const payable = await this.ledgerService.balanceEligible(unit, {
      includeDeliveryFee: SETTLEMENT_DELIVERY_FEE_IN_NET,
    });
    return {
      items: rows.slice(0, q.limit).map((r) => this.toShop(r)),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      payableNowPaise: payable,
    };
  }

  async shopOne(accountId: string, unitId: string, id: string): Promise<PharmacySettlementDetail> {
    await pharmacyScope(this.workspaces, accountId, unitId, SETTLEMENTS_NEED);
    const row = await this.findSealed(id, new Types.ObjectId(unitId));
    return { ...this.toShop(row), lines: await this.lines(row._id) };
  }

  async shopCsv(
    accountId: string,
    unitId: string,
    id: string,
  ): Promise<{ csv: string; filename: string }> {
    const d = await this.shopOne(accountId, unitId, id);
    const csv = toCsv([
      ['Order', 'Type', 'Amount', 'Date'],
      ...d.lines.map((l) => [l.orderNumber, l.type, money(l.amountPaise), l.at]),
      [],
      ['Gross', money(d.grossPaise)],
      ['Commission', money(d.commissionPaise)],
      ['Refunds', money(d.refundsPaise)],
      ['Net payable', money(d.netPaise)],
    ]);
    return { csv, filename: `${d.number.replace(/\//g, '-')}.csv` };
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async scopedFilter(
    q: { status?: string; unitId?: string; from?: string; to?: string },
    viewer?: PlatformUser,
  ): Promise<FilterQuery<PharmacySettlementRecord>> {
    const filter = this.adminFilter(q);
    const limited = await this.unitLimit(viewer);
    if (!limited) return filter;
    if (q.unitId && !limited.some((id) => id.equals(q.unitId!))) return { ...filter, unitId: { $in: [] } };
    if (!q.unitId) filter.unitId = { $in: limited };
    return filter;
  }

  private async unitLimit(viewer?: PlatformUser): Promise<Types.ObjectId[] | null> {
    if (unrestricted(viewer)) return null;
    // A limited person with no scope service sees nothing: never fall back to everything.
    if (!this.scope) return [];
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return null;
    return ids.filter((id) => isValidObjectId(id)).map((id) => new Types.ObjectId(id));
  }

  private async allowsUnit(viewer: PlatformUser | undefined, unitId: string): Promise<boolean> {
    const limited = await this.unitLimit(viewer);
    if (!limited) return true;
    return limited.some((id) => id.toHexString() === unitId);
  }

  private adminFilter(q: {
    status?: string;
    unitId?: string;
    from?: string;
    to?: string;
  }): FilterQuery<PharmacySettlementRecord> {
    const f: FilterQuery<PharmacySettlementRecord> = { sealedAt: { $ne: null } };
    if (q.status) f.status = q.status;
    if (q.unitId) f.unitId = new Types.ObjectId(q.unitId);
    if (q.from || q.to) {
      f.periodTo = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    }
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

  private async shopNames(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.shops
      .find({ unitId: { $in: ids } }, { unitId: 1, name: 1 })
      .lean()
      .exec();
    return new Map(rows.map((s) => [s.unitId.toHexString(), s.name]));
  }

  private async lines(settlementId: Types.ObjectId): Promise<PharmacySettlementLine[]> {
    const rows = await this.ledger
      .find({ settlementId })
      .sort({ at: 1, orderNumber: 1, type: 1 })
      .lean()
      .exec();
    return rows.map((e) => ({
      orderNumber: e.orderNumber,
      type: e.type,
      amountPaise: e.amountPaise,
      at: e.at.toISOString(),
    }));
  }

  private toAdmin(row: Stored, shopName: string): AdminPharmacySettlement {
    return { ...this.toShop(row), unitId: row.unitId.toHexString(), shopName };
  }

  private toShop(row: Stored): PharmacySettlement {
    return {
      id: row._id.toHexString(),
      number: row.number,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      status: row.status,
      grossPaise: row.grossPaise,
      commissionPaise: row.commissionPaise,
      refundsPaise: row.refundsPaise,
      deliveryFeesPaise: row.deliveryFeesPaise,
      netPaise: row.netPaise,
      orderCount: row.orderCount,
      generatedAt: row.generatedAt.toISOString(),
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      reference: row.reference,
    };
  }
}
