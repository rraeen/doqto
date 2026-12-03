import { LabAuditListSchema, type LabAuditList } from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditLog } from '../audit/audit-log.schema';
import { AppException } from '../common/http/app-exception';
import { LabBooking, LabCategory, LabTest } from './lab.schema';

/**
 * Lab actions for one lab (LB-25). The list has who, the action, the booking code and the status
 * change. It never includes a test name, a phone or a file.
 */
@Injectable()
export class LabAuditService {
  constructor(
    @InjectModel(AuditLog.name) private readonly logs: Model<AuditLog>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(LabTest.name) private readonly tests: Model<LabTest>,
    @InjectModel(LabCategory.name) private readonly categories: Model<LabCategory>,
  ) {}

  async forLab(query: Record<string, unknown>): Promise<LabAuditList> {
    const unitId = typeof query.unitId === 'string' ? query.unitId : '';
    if (!isValidObjectId(unitId)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'unitId', message: 'Choose a lab' }],
      });
    }
    const unit = new Types.ObjectId(unitId);
    const [bookings, tests, categories] = await Promise.all([
      this.bookings.find({ unitId: unit }, { _id: 1 }).limit(500).exec(),
      this.tests.find({ unitId: unit }, { _id: 1 }).limit(500).exec(),
      this.categories.find({ unitId: unit }, { _id: 1 }).limit(200).exec(),
    ]);
    const ids = [...bookings, ...tests, ...categories].map((row) => row._id);
    const filter: Record<string, unknown> = {
      entityId: { $in: ids },
      action: { $regex: '^lab\\.' },
    };
    const day = typeof query.day === 'string' ? query.day : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const start = new Date(`${day}T00:00:00+05:30`);
      filter.at = { $gte: start, $lt: new Date(start.getTime() + 86_400_000) };
    }
    const rows = await this.logs.find(filter).sort({ at: -1 }).limit(100).exec();
    return LabAuditListSchema.parse({
      items: rows.map((row) => ({
        at: row.at.toISOString(),
        action: row.action,
        actorId: row.actorUserId.toHexString(),
        code: text(row.after?.code),
        from: text(row.after?.from),
        to: text(row.after?.to),
      })),
    });
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
