import { ViewLogListSchema, ViewLogQuerySchema, type ViewLogList } from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { zodCheck } from '../common/http/zod-check';
import { Account } from './account.schema';
import { AdminViewLog } from './admin-view-log.schema';

function dayRange(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T00:00:00+05:30`);
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

/** Who opened a patient phone, address or name, filterable by person and by IST day. */
@Injectable()
export class PlatformViewLogService {
  constructor(
    @InjectModel(AdminViewLog.name) private readonly logs: Model<AdminViewLog>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
  ) {}

  async list(query: Record<string, unknown>): Promise<ViewLogList> {
    const req = zodCheck(ViewLogQuerySchema, {
      ...(typeof query.accountId === 'string' && query.accountId ? { accountId: query.accountId } : {}),
      ...(typeof query.day === 'string' && query.day ? { day: query.day } : {}),
    });
    const filter: Record<string, unknown> = {};
    if (req.accountId) filter.accountId = req.accountId;
    if (req.day) {
      const range = dayRange(req.day);
      filter.at = { $gte: range.from, $lt: range.to };
    }
    const rows = await this.logs.find(filter).sort({ at: -1 }).limit(100).exec();
    const ids = [...new Set(rows.map((row) => row.accountId))];
    const people = ids.length
      ? await this.accounts.find({ _id: { $in: ids } }).select('name').exec()
      : [];
    const names = new Map(people.map((person) => [person._id.toHexString(), person.name]));
    return ViewLogListSchema.parse({
      items: rows.map((row) => ({
        accountId: row.accountId,
        accountName: names.get(row.accountId) ?? row.accountId,
        orderId: row.orderId,
        ...(row.subject ? { subject: row.subject } : {}),
        field: row.field,
        at: row.at.toISOString(),
      })),
    });
  }
}
