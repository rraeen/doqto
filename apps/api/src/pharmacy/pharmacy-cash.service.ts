import {
  ClosePharmacyCashDayRequestSchema,
  PharmacyCashQuerySchema,
  RecordPharmacyCashDepositRequestSchema,
  type PharmacyCashDay,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';

import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { PharmacyCashClose } from './pharmacy-cash-close.schema';
import { PharmacyCashDeposit } from './pharmacy-cash-deposit.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyOrder } from './pharmacy-order.schema';

/** The IST calendar day (`YYYY-MM-DD`) of an instant. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

const invalid = (path: string, message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message, {
    issues: [{ path, message }],
  });

/**
 * Cash on delivery reconciliation (PH-101). Doqto staff record the cash at the door when they mark
 * an order delivered; they hand it to Doqto; an admin records the deposit per staff member per day.
 * A deposit marks that staff member's collected orders of that day `deposited` and brings the
 * ledger up to date, which makes the orders settlement-eligible. Admin only; audit-logged; only
 * ids, amounts and order numbers are written.
 */
@Injectable()
export class PharmacyCashService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyCashDeposit.name) private readonly deposits: Model<PharmacyCashDeposit>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly ledger: PharmacyLedgerService,
    private readonly audit: AuditService,
    @Optional() private readonly scope?: PlatformScopeService,
    @Optional()
    @InjectModel(PharmacyCashClose.name)
    private readonly closes?: Model<PharmacyCashClose>,
  ) {}

  /** Per staff member for one day: orders, collected, deposited, outstanding. */
  async day(rawQuery: unknown, viewer?: PlatformUser): Promise<PharmacyCashDay> {
    const q = zodCheck(PharmacyCashQuerySchema, rawQuery);
    return this.dayFor(q.date ?? istDate(new Date()), viewer);
  }

  private async dayFor(date: string, viewer?: PlatformUser): Promise<PharmacyCashDay> {
    const orders = await this.orders
      .find({
        'cod.collectedDay': date,
        'cod.cashStatus': { $in: ['collected', 'deposited'] },
        ...(await this.unitFilter(viewer)),
      })
      .select('number cod')
      .exec();
    const deposits = await this.deposits.find({ date }).sort({ depositedAt: 1 }).exec();
    const staffIds = new Set<string>();
    for (const o of orders) if (o.cod?.collectedBy) staffIds.add(o.cod.collectedBy.toHexString());
    const names = new Map(
      (
        await this.accounts
          .find({ _id: { $in: [...staffIds].map((id) => new Types.ObjectId(id)) } }, { name: 1 })
          .exec()
      ).map((a) => [a._id.toHexString(), a.name]),
    );
    const rows = [...staffIds].map((id) => {
      const mine = orders.filter((o) => o.cod?.collectedBy?.toHexString() === id);
      const collectedPaise = mine.reduce((n, o) => n + (o.cod?.cashCollectedPaise ?? 0), 0);
      const depositedPaise = mine
        .filter((o) => o.cod?.cashStatus === 'deposited')
        .reduce((n, o) => n + (o.cod?.cashCollectedPaise ?? 0), 0);
      const last = deposits.filter((d) => d.staffId.toHexString() === id).at(-1);
      return {
        staffId: id,
        staffName: names.get(id) ?? 'Staff',
        orders: mine.length,
        collectedPaise,
        depositedPaise,
        outstandingPaise: collectedPaise - depositedPaise,
        outstandingOrders: mine
          .filter((o) => o.cod?.cashStatus === 'collected')
          .map((o) => o.number),
        depositReference: last?.reference ?? null,
        depositedAt: last ? last.depositedAt.toISOString() : null,
      };
    });
    rows.sort((a, b) => a.staffName.localeCompare(b.staffName));
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const closed = this.closes ? await this.closes.findOne({ date }).exec() : null;
    return {
      date,
      rows,
      totals: {
        orders: sum((r) => r.orders),
        collectedPaise: sum((r) => r.collectedPaise),
        depositedPaise: sum((r) => r.depositedPaise),
        outstandingPaise: sum((r) => r.outstandingPaise),
      },
      closed: Boolean(closed),
      closeNote: closed?.note ?? null,
    };
  }

  /** Closes the day. Cash still outstanding needs a note; a balanced day does not. */
  async close(admin: PlatformUser, body: unknown): Promise<PharmacyCashDay> {
    const req = zodCheck(ClosePharmacyCashDayRequestSchema, body);
    const day = await this.dayFor(req.date, admin);
    if (!this.closes) throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This day cannot be closed');
    if (day.closed) throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This day is already closed');
    if (day.totals.outstandingPaise > 0 && !req.note) {
      throw invalid('note', 'Write why the cash does not match before closing the day');
    }
    const close = await this.closes.create({
      date: req.date,
      note: req.note ?? null,
      closedBy: new Types.ObjectId(admin.id),
      at: new Date(),
    });
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.cash_close',
      entity: 'pharmacyCashClose',
      entityId: close._id,
      before: { outstandingPaise: day.totals.outstandingPaise },
      after: { date: req.date, note: req.note ?? null },
    });
    return this.dayFor(req.date, admin);
  }

  /** Confirms the cash a staff member handed in for a day. The amount must be what is outstanding. */
  async recordDeposit(admin: PlatformUser, body: unknown): Promise<PharmacyCashDay> {
    const req = zodCheck(RecordPharmacyCashDepositRequestSchema, body);
    const staffId = new Types.ObjectId(req.staffId);
    const pending = await this.orders
      .find({
        'cod.collectedBy': staffId,
        'cod.collectedDay': req.date,
        'cod.cashStatus': 'collected',
        ...(await this.unitFilter(admin)),
      })
      .select('_id cod')
      .exec();
    if (pending.length === 0) {
      throw AppException.notFound(
        'No cash is waiting to be deposited for that staff member and day',
      );
    }
    const due = pending.reduce((n, o) => n + (o.cod?.cashCollectedPaise ?? 0), 0);
    if (req.amountPaise !== due) {
      throw invalid('amountPaise', `The outstanding cash is Rs ${(due / 100).toFixed(2)}`);
    }
    const at = new Date();
    const deposit = await this.deposits.create({
      staffId,
      date: req.date,
      amountPaise: due,
      reference: req.reference,
      recordedBy: new Types.ObjectId(admin.id),
      depositedAt: at,
    });
    // Each order moves once: a repeated deposit finds none left (and was refused above).
    const done: PharmacyOrder[] = [];
    for (const o of pending) {
      const moved = await this.orders
        .findOneAndUpdate(
          { _id: o._id, 'cod.cashStatus': 'collected' },
          {
            $set: {
              'cod.cashStatus': 'deposited',
              'cod.depositedAt': at,
              'cod.depositId': deposit._id,
            },
          },
          { new: true },
        )
        .exec();
      if (moved) {
        done.push(moved);
        await this.ledger.syncOrder(moved);
      }
    }
    await this.audit.record({
      actorUserId: admin.id,
      action: 'pharmacy.cash_deposit',
      entity: 'pharmacyCashDeposit',
      entityId: deposit._id,
      before: {},
      after: {
        staffId: req.staffId,
        date: req.date,
        amountPaise: due,
        orders: done.length,
        reference: req.reference,
      },
    });
    return this.dayFor(req.date, admin);
  }

  private async unitFilter(viewer?: PlatformUser): Promise<Record<string, unknown>> {
    if (unrestricted(viewer)) return {};
    // A limited person with no scope service sees nothing: never fall back to everything.
    if (!this.scope) return { unitId: { $in: [] } };
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return {};
    return {
      unitId: {
        $in: ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id)),
      },
    };
  }
}
