import {
  LAB_INVOICE_TAX_PERCENT_MAX,
  LAB_REVENUE_DEFAULT_DAYS,
  LAB_REVENUE_MAX_INVOICES,
  LabRevenueQuerySchema,
  OBJECT_ID_REGEX,
  labTaxIncludedPaise,
  type LabInvoice,
  type LabRevenue,
  type LabRevenueDay,
  type LabRevenueGroup,
  type Workspace,
} from '@doqto/shared';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { AppConfig } from '../config/app-config.service';
import {
  requireOwner,
  requirePermission,
  WorkspacesService,
} from '../console-auth/workspaces.service';
import { financialYear, istDay, shopCodeOf } from '../pharmacy/pharmacy-invoice-math';
import { LabInvoiceRecord, type LabInvoiceSnapshot } from './lab-invoice.schema';
import { LabLedgerEntry } from './lab-ledger.schema';
import { Lab, LabBooking, LabCategory, LabTest } from './lab.schema';

/** A sample was taken: the lab has done (or is doing) the work, so a paid booking gets an invoice. */
const INVOICEABLE = ['sample_collected', 'processing', 'report_ready', 'completed'];
/** Online payment statuses that mean the money was captured. */
const CAPTURED = ['paid', 'refund_pending', 'refunded'];
/** Tries to take a serial this many times before giving up (each failed try means someone else took it). */
const SERIAL_TRIES = 200;
const DAY_MS = 86_400_000;
const IST = 'Asia/Kolkata';

const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const startOf = (day: string): Date => new Date(`${day}T00:00:00+05:30`);
const nz = (n: number): number => (n === 0 ? 0 : n);
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;
const duplicateOn = (e: unknown, field: string): boolean =>
  isDuplicate(e) &&
  Object.keys((e as { keyPattern?: Record<string, unknown> }).keyPattern ?? {}).includes(field);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `LI/<lab code>/<financial year>/<6 digit serial>`. */
export const labInvoiceNumber = (labCode: string, fy: string, seq: number): string =>
  `LI/${labCode}/${fy}/${String(seq).padStart(6, '0')}`;

type BookingRow = LabBooking & { _id: Types.ObjectId };
type Stored = LabInvoiceRecord & { _id: Types.ObjectId };

/** What was received for a booking, and when: the online payment, or what the lab recorded. */
function receipt(
  b: BookingRow,
): { amountPaise: number; paidAt: Date; method: 'online' | 'at_lab' } | null {
  if (b.paymentMethod === 'online') {
    const p = b.onlinePayment;
    if (!p?.paymentId || !CAPTURED.includes(p.status) || !p.paidAt) return null;
    return { amountPaise: p.amountPaise, paidAt: p.paidAt, method: 'online' };
  }
  if (!b.payment) return null;
  return { amountPaise: b.payment.amountPaise, paidAt: b.payment.paidAt, method: 'at_lab' };
}

/** Processed refunds of the online payment. */
const processedRefunds = (b: BookingRow) =>
  (b.onlinePayment?.refunds ?? []).filter((r) => r.status === 'processed');

/**
 * Lab invoices and the lab's revenue view (LB-38), from the pharmacy design (PH-61, PH-63).
 *
 * **Who gets an invoice.** A booking that was paid (an online payment captured, or a payment the lab
 * recorded at the counter, more than zero) and whose sample was collected. An online booking that
 * had any refund asked before its invoice was made gets none. A refund after the invoice leaves it
 * as it is (numbers are never taken back); the invoice shows the refund. A correction of a counter
 * payment after the invoice was made does not change the invoice (it is a copy made once).
 *
 * **Numbering** is gap-free per lab and financial year (of the payment day, IST): a serial is
 * claimed only by inserting the invoice that carries it, checked by a unique index; on a clash
 * nothing is stored and the next serial is tried. Invoices are made on first request (the patient's
 * or the lab's page, or the revenue view), so numbers follow that order.
 *
 * **Tax** is not confirmed by an accountant: the percent comes from `LAB_INVOICE_TAX_PERCENT`
 * (default none), is copied onto the invoice, and every invoice says the treatment is pending.
 * Everything is 404 while `LAB_INVOICES_ENABLED` is off, except the revenue figures.
 */
@Injectable()
export class LabInvoicesService {
  private readonly logger = new Logger(LabInvoicesService.name);

  constructor(
    @InjectModel(LabInvoiceRecord.name) private readonly invoices: Model<LabInvoiceRecord>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(LabTest.name) private readonly tests: Model<LabTest>,
    @InjectModel(LabCategory.name) private readonly categories: Model<LabCategory>,
    @InjectModel(LabLedgerEntry.name) private readonly ledger: Model<LabLedgerEntry>,
    private readonly workspaces: WorkspacesService,
    private readonly config: AppConfig,
  ) {}

  // ---- Invoices ----------------------------------------------------------------------------------

  /** The patient's own booking. Another patient's is 404. */
  async patientInvoice(userId: string, bookingId: string): Promise<LabInvoice> {
    this.requireEnabled();
    if (!OBJECT_ID_REGEX.test(bookingId)) throw AppException.notFound('Booking not found');
    const b = (await this.bookings
      .findOne({ _id: bookingId, patientUserId: new Types.ObjectId(userId) })
      .lean()
      .exec()) as BookingRow | null;
    if (!b) throw AppException.notFound('Booking not found');
    return this.view(b, await this.ensureInvoice(b));
  }

  /** A booking of the lab, for the owner or a member who manages bookings. */
  async labInvoice(accountId: string, unitId: string, bookingId: string): Promise<LabInvoice> {
    this.requireEnabled();
    const ws = await this.labScope(accountId, unitId);
    requirePermission(ws, 'bookings');
    if (!OBJECT_ID_REGEX.test(bookingId)) throw AppException.notFound('Booking not found');
    const b = (await this.bookings
      .findOne({ _id: bookingId, unitId: new Types.ObjectId(unitId) })
      .lean()
      .exec()) as BookingRow | null;
    if (!b) throw AppException.notFound('Booking not found');
    return this.view(b, await this.ensureInvoice(b));
  }

  /** The stored invoice of the booking, or a new one with the next serial. 409 if it gets none. */
  async ensureInvoice(booking: BookingRow): Promise<Stored> {
    const existing = await this.invoices.findOne({ bookingId: booking._id }).lean().exec();
    if (existing) return existing as Stored;
    // A fresh read: the booking may have moved since the caller read it.
    const b = ((await this.bookings.findById(booking._id).lean().exec()) as BookingRow) ?? booking;
    const paid = receipt(b);
    if (!paid || paid.amountPaise <= 0) throw conflict('The invoice is ready once the booking is paid');
    if (!INVOICEABLE.includes(b.status)) {
      throw conflict('The invoice is ready once the sample is collected');
    }
    if ((b.onlinePayment?.refunds ?? []).length > 0 || (b.onlinePayment?.refundRequestedPaise ?? 0) > 0) {
      throw conflict('This payment was refunded, so there is no invoice');
    }

    const snapshot = await this.snapshotOf(b, paid);
    const fy = financialYear(snapshot.issuedOn);
    const code = shopCodeOf(b.unitId.toHexString());
    for (let attempt = 0; attempt < SERIAL_TRIES; attempt += 1) {
      const last = await this.invoices
        .findOne({ unitId: b.unitId, fy }, { seq: 1 })
        .sort({ seq: -1 })
        .lean()
        .exec();
      const seq = (last?.seq ?? 0) + 1;
      try {
        const created = await this.invoices.create({
          unitId: b.unitId,
          bookingId: b._id,
          patientUserId: b.patientUserId,
          bookingCode: b.code,
          number: labInvoiceNumber(code, fy, seq),
          fy,
          seq,
          issuedAt: new Date(),
          snapshot,
        });
        return created.toObject() as Stored;
      } catch (e) {
        if (!isDuplicate(e)) throw e;
        if (duplicateOn(e, 'bookingId')) {
          // Another request made this booking's invoice first: that one stands, no serial was used.
          const mine = await this.invoices.findOne({ bookingId: b._id }).lean().exec();
          if (mine) return mine as Stored;
        }
        await sleep(Math.floor(Math.random() * 8));
      }
    }
    this.logger.error(`Could not number the invoice of lab booking ${b.code}`);
    throw conflict('The invoice could not be numbered right now. Please try again.');
  }

  private async snapshotOf(
    b: BookingRow,
    paid: NonNullable<ReturnType<typeof receipt>>,
  ): Promise<LabInvoiceSnapshot> {
    const lab = await this.labs.findOne({ unitId: b.unitId }).lean().exec();
    const raw = Number(this.config.labInvoiceTaxPercent) || 0;
    const taxPercent = Math.min(Math.max(raw, 0), LAB_INVOICE_TAX_PERCENT_MAX);
    const taxPaise = labTaxIncludedPaise(paid.amountPaise, taxPercent);
    const lines = b.items.map((i) => ({ name: i.name, pricePaise: i.pricePaise }));
    return {
      lab: { name: lab?.name ?? 'Lab', address: lab?.address ?? '', city: lab?.cityLabel ?? '' },
      patientName: b.patientName,
      issuedOn: istDay(paid.paidAt),
      lines,
      adjustmentPaise: nz(paid.amountPaise - lines.reduce((n, l) => n + l.pricePaise, 0)),
      totalPaise: paid.amountPaise,
      paymentMethod: paid.method,
      paymentMode: paid.method === 'at_lab' ? (b.payment?.mode ?? null) : null,
      taxPercent,
      taxPaise,
      taxablePaise: paid.amountPaise - taxPaise,
    };
  }

  private view(b: BookingRow, inv: Stored): LabInvoice {
    const refunds = processedRefunds(b);
    const refunded = refunds.reduce((n, r) => n + r.amountPaise, 0);
    const lastAt = refunds
      .map((r) => r.processedAt ?? r.at)
      .sort((x, y) => y.getTime() - x.getTime())[0];
    return {
      number: inv.number,
      bookingCode: inv.bookingCode,
      ...inv.snapshot,
      taxStatus: 'pending_accountant',
      refund: refunded > 0 && lastAt ? { amountPaise: refunded, on: istDay(lastAt) } : null,
    };
  }

  // ---- Revenue (owner only, read only) ------------------------------------------------------------

  async revenue(
    accountId: string,
    unitId: string,
    rawQuery: unknown,
    now: Date = new Date(),
  ): Promise<LabRevenue> {
    const q = zodCheck(LabRevenueQuerySchema, rawQuery ?? {});
    requireOwner(await this.labScope(accountId, unitId));
    const to = q.to ?? istDay(now);
    const from = q.from ?? addDays(to, -(LAB_REVENUE_DEFAULT_DAYS - 1));
    // The defaults can still make a range the schema could not see whole.
    zodCheck(LabRevenueQuerySchema, { from, to });

    const unit = new Types.ObjectId(unitId);
    const start = startOf(from);
    const end = startOf(addDays(to, 1));
    const inRange = { $gte: start, $lt: end };
    const rows = (await this.bookings
      .find(
        {
          unitId: unit,
          $or: [
            { paymentMethod: 'online', 'onlinePayment.paidAt': inRange },
            { paymentMethod: { $ne: 'online' }, 'payment.paidAt': inRange },
            {
              'onlinePayment.refunds': {
                $elemMatch: { status: 'processed', $or: [{ processedAt: inRange }, { at: inRange }] },
              },
            },
          ],
        },
        { patientName: 0, patientPhone: 0, address: 0, note: 0 },
      )
      .limit(20_000)
      .lean()
      .exec()) as BookingRow[];

    const days = new Map<string, LabRevenueDay>();
    for (let d = from; d <= to; d = addDays(d, 1)) {
      days.set(d, {
        day: d,
        bookings: 0,
        onlinePaise: 0,
        atLabPaise: 0,
        refundsPaise: 0,
        commissionPaise: 0,
        netPaise: 0,
      });
    }
    const within = (at: Date) => at >= start && at < end;
    const sold: { testId: Types.ObjectId; pricePaise: number }[] = [];
    const invoiceable: { b: BookingRow; at: Date }[] = [];

    for (const b of rows) {
      const paid = receipt(b);
      if (paid && within(paid.paidAt)) {
        const d = days.get(istDay(paid.paidAt));
        if (d) {
          d.bookings += 1;
          if (paid.method === 'online') d.onlinePaise += paid.amountPaise;
          else d.atLabPaise += paid.amountPaise;
        }
        const refunded = b.onlinePayment?.refundedPaise ?? 0;
        if (refunded < paid.amountPaise) {
          for (const i of b.items) sold.push({ testId: i.testId, pricePaise: i.pricePaise });
        }
        invoiceable.push({ b, at: paid.paidAt });
      }
      for (const r of processedRefunds(b)) {
        const at = r.processedAt ?? r.at;
        if (!within(at)) continue;
        const d = days.get(istDay(at));
        if (d) d.refundsPaise += r.amountPaise;
      }
    }

    const commission = await this.ledger
      .aggregate<{ _id: string; total: number }>([
        { $match: { unitId: unit, at: inRange } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: IST } },
            total: { $sum: '$commissionPaise' },
          },
        },
      ])
      .exec();
    for (const c of commission) {
      const d = days.get(c._id);
      if (d) d.commissionPaise = nz(d.commissionPaise + c.total);
    }
    const list = [...days.values()].map((d) => ({
      ...d,
      netPaise: nz(d.onlinePaise + d.atLabPaise - d.refundsPaise - d.commissionPaise),
    }));
    const totals = list.reduce(
      (t, d) => ({
        bookings: t.bookings + d.bookings,
        onlinePaise: t.onlinePaise + d.onlinePaise,
        atLabPaise: t.atLabPaise + d.atLabPaise,
        refundsPaise: t.refundsPaise + d.refundsPaise,
        commissionPaise: nz(t.commissionPaise + d.commissionPaise),
        netPaise: nz(t.netPaise + d.netPaise),
      }),
      { bookings: 0, onlinePaise: 0, atLabPaise: 0, refundsPaise: 0, commissionPaise: 0, netPaise: 0 },
    );

    const enabled = this.config.labInvoicesEnabled;
    return {
      from,
      to,
      days: list,
      groups: await this.groups(unit, sold),
      totals,
      invoicesEnabled: enabled,
      invoices: enabled ? await this.invoicesOf(invoiceable) : [],
    };
  }

  /** Tests sold, by the lab's test group now (a test with no group, or a removed one, is `null`). */
  private async groups(
    unit: Types.ObjectId,
    sold: { testId: Types.ObjectId; pricePaise: number }[],
  ): Promise<LabRevenueGroup[]> {
    const ids = [...new Set(sold.map((s) => s.testId.toHexString()))];
    const [tests, cats] = await Promise.all([
      this.tests
        .find({ unitId: unit, _id: { $in: ids } }, { categoryId: 1 })
        .lean()
        .exec(),
      this.categories.find({ unitId: unit }, { name: 1 }).lean().exec(),
    ]);
    const names = new Map(cats.map((c) => [c._id.toHexString(), c.name]));
    const catOf = new Map(
      tests.map((t) => {
        const c = t.categoryId?.toHexString() ?? null;
        return [t._id.toHexString(), c && names.has(c) ? c : null];
      }),
    );
    const by = new Map<string | null, LabRevenueGroup>();
    for (const s of sold) {
      const id = catOf.get(s.testId.toHexString()) ?? null;
      const g = by.get(id) ?? {
        categoryId: id,
        name: id ? (names.get(id) ?? null) : null,
        tests: 0,
        amountPaise: 0,
      };
      g.tests += 1;
      g.amountPaise += s.pricePaise;
      by.set(id, g);
    }
    return [...by.values()].sort(
      (a, b) =>
        b.amountPaise - a.amountPaise ||
        Number(a.categoryId === null) - Number(b.categoryId === null) ||
        (a.name ?? '').localeCompare(b.name ?? ''),
    );
  }

  /** Makes the missing invoices of the range, oldest payment first, and lists them. */
  private async invoicesOf(list: { b: BookingRow; at: Date }[]): Promise<LabRevenue['invoices']> {
    const out: LabRevenue['invoices'] = [];
    const sorted = list.sort((x, y) => x.at.getTime() - y.at.getTime());
    for (const { b } of sorted.slice(0, 2 * LAB_REVENUE_MAX_INVOICES)) {
      if (out.length >= LAB_REVENUE_MAX_INVOICES) break;
      let inv: Stored;
      try {
        inv = await this.ensureInvoice(b);
      } catch (e) {
        if (e instanceof AppException && e.getStatus() === HttpStatus.CONFLICT) continue;
        throw e;
      }
      out.push({
        bookingId: b._id.toHexString(),
        number: inv.number,
        bookingCode: inv.bookingCode,
        issuedOn: inv.snapshot.issuedOn,
        totalPaise: inv.snapshot.totalPaise,
        refundedPaise: processedRefunds(b).reduce((n, r) => n + r.amountPaise, 0),
      });
    }
    return out;
  }

  // ---- Helpers ---------------------------------------------------------------------------------

  private requireEnabled(): void {
    if (!this.config.labInvoicesEnabled) throw AppException.notFound('Not found');
  }

  private async labScope(accountId: string, unitId: string): Promise<Workspace> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    return ws;
  }
}
