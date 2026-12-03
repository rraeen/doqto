import { DEFAULT_LAB_COMMISSION_PERCENT } from '@doqto/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { LabCommissionChange, LabLedgerEntry } from './lab-ledger.schema';
import { LabBooking } from './lab.schema';

/** `amount * percent / 100`, rounded to the paisa. */
export const labCommissionOf = (amountPaise: number, percent: number): number =>
  Math.round((amountPaise * percent) / 100);

/** A booking is payable to the lab from the first moment its report was ready. */
const DONE = ['report_ready', 'completed'];
/** Payment statuses that mean money was captured. */
const CAPTURED = ['paid', 'refund_pending', 'refunded'];

const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;
const nz = (n: number): number => (n === 0 ? 0 : n);

type BookingRef = { _id: Types.ObjectId } | Types.ObjectId | string;

/**
 * The money ledger of online lab payments (LB-37), the pharmacy design (PH-60). `syncBooking` is
 * the one writer: it reads the booking and writes whatever its state implies and is not written yet,
 * so it is safe to call twice, in parallel or late. `sweep` calls it for every online-paid booking,
 * which covers payments made before the ledger existed and writes that failed; it runs before each
 * settlement run and as a job.
 *
 * - `payment`: once the payment is captured. Its commission is the lab's percent at the time the
 *   patient paid (default 0%), so a later change of the percent never rewrites an old payment.
 * - `refund`: one per refund the gateway processed, keyed by the refund's key; it gives back its
 *   share of the commission.
 * - `eligibleAt` (payable to the lab): when the booking's report was first ready (`report_ready`,
 *   or `completed`), and no refund is still open. A booking that ends before that (rejected,
 *   expired, cancelled, no-show) is never payable: its payment and refund cancel out.
 *
 * Pay-at-lab bookings have no online payment and are never written: the lab already has the money.
 */
@Injectable()
export class LabLedgerService {
  private readonly logger = new Logger(LabLedgerService.name);

  constructor(
    @InjectModel(LabLedgerEntry.name) private readonly ledger: Model<LabLedgerEntry>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(LabCommissionChange.name)
    private readonly commissions: Model<LabCommissionChange>,
  ) {}

  /** The lab's commission percent in force at `at` (now by default). */
  async percentAt(unitId: Types.ObjectId | string, at: Date = new Date()): Promise<number> {
    const row = await this.commissions
      .findOne({ unitId: new Types.ObjectId(String(unitId)), at: { $lte: at } })
      .sort({ at: -1, _id: -1 })
      .lean()
      .exec();
    return row?.percent ?? DEFAULT_LAB_COMMISSION_PERCENT;
  }

  /** Brings the ledger of one booking in step with it. Never throws: a failure is logged by code. */
  async syncBooking(ref: BookingRef): Promise<void> {
    const id = idOf(ref);
    if (!id) return;
    let code = id.toHexString();
    try {
      const b = await this.bookings.findById(id).lean().exec();
      const pay = b?.onlinePayment;
      if (!b || !pay?.paymentId || !CAPTURED.includes(pay.status)) return;
      code = b.code;
      const base = { unitId: b.unitId, bookingId: b._id, bookingCode: b.code };
      const paidAt = pay.paidAt ?? (b as unknown as { createdAt: Date }).createdAt ?? new Date();
      const percent = await this.percentAt(b.unitId, paidAt);
      const commission = labCommissionOf(pay.amountPaise, percent);
      await this.put(base, 'payment', 'payment', pay.amountPaise, commission, percent, paidAt);

      const refunds = pay.refunds ?? [];
      for (const r of refunds.filter((x) => x.status === 'processed')) {
        const share =
          pay.amountPaise > 0 ? Math.round((commission * r.amountPaise) / pay.amountPaise) : 0;
        const at = r.processedAt ?? r.at;
        await this.put(base, 'refund', r.key, -r.amountPaise, nz(-share), percent, at);
      }

      const done = DONE.includes(b.status)
        ? (b.statusHistory.find((h) => DONE.includes(h.status))?.at ??
          b.reportUploadedAt ??
          new Date())
        : null;
      const refundOpen = refunds.some((r) => r.status !== 'processed');
      if (done && !refundOpen) {
        // A refund after the report gets its own time, so it falls in the period it happened in.
        await this.ledger
          .updateMany({ bookingId: b._id, eligibleAt: null }, [
            { $set: { eligibleAt: { $max: [done, '$at'] } } },
          ])
          .exec();
      }
    } catch {
      this.logger.error(`Could not write the ledger of lab booking ${code}`);
    }
  }

  /**
   * Syncs every online-paid booking (of one lab, if given). Repairs payments made before the
   * ledger existed and writes that failed. Returns how many bookings it looked at.
   */
  async sweep(unitId?: Types.ObjectId | string): Promise<number> {
    const filter: Record<string, unknown> = { 'onlinePayment.paymentId': { $ne: null } };
    if (unitId) filter.unitId = new Types.ObjectId(String(unitId));
    const ids = await this.bookings.find(filter, { _id: 1 }).lean().exec();
    for (const { _id } of ids) await this.syncBooking(_id);
    return ids.length;
  }

  /** The lab's share payable now and not on a statement; and its share still awaiting a report. */
  async balances(
    unitId: Types.ObjectId | string,
  ): Promise<{ payableNowPaise: number; awaitingPaise: number }> {
    const rows = await this.ledger
      .aggregate<{ _id: boolean; total: number }>([
        { $match: { unitId: new Types.ObjectId(String(unitId)), settlementId: null } },
        { $group: { _id: { $ne: ['$eligibleAt', null] }, total: { $sum: '$labPaise' } } },
      ])
      .exec();
    return {
      payableNowPaise: nz(rows.find((r) => r._id === true)?.total ?? 0),
      awaitingPaise: nz(rows.find((r) => r._id === false)?.total ?? 0),
    };
  }

  private async put(
    base: { unitId: Types.ObjectId; bookingId: Types.ObjectId; bookingCode: string },
    type: 'payment' | 'refund',
    key: string,
    amountPaise: number,
    commissionPaise: number,
    percent: number,
    at: Date,
  ): Promise<void> {
    try {
      await this.ledger
        .updateOne(
          { bookingId: base.bookingId, type, key },
          {
            $setOnInsert: {
              ...base,
              type,
              key,
              amountPaise,
              commissionPaise,
              labPaise: nz(amountPaise - commissionPaise),
              percent,
              at,
              eligibleAt: null,
              settlementId: null,
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (e) {
      // Two writers inserted the same entry at once: the unique index kept one.
      if (!isDuplicate(e)) throw e;
    }
  }
}

function idOf(ref: BookingRef): Types.ObjectId | null {
  if (typeof ref === 'string') return isValidObjectId(ref) ? new Types.ObjectId(ref) : null;
  return ref instanceof Types.ObjectId ? ref : ref._id;
}
