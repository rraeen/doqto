import {
  LabReportAccessListSchema,
  LabReportAccessQuerySchema,
  type LabReportAccessList,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { LabBooking } from './lab.schema';
import { LabReportAccess } from './lab-report-access.schema';

function dayRange(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T00:00:00+05:30`);
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

const person = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Unknown';

/** Who was given a link to a lab report. Rows hold no file and no report content. */
@Injectable()
export class LabReportAccessService {
  constructor(
    @InjectModel(LabReportAccess.name) private readonly logs: Model<LabReportAccess>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
  ) {}

  async record(input: {
    bookingId: string;
    actorId: string;
    actorName: string;
    role: 'patient' | 'lab';
    action: 'open' | 'download';
    at?: Date;
  }): Promise<void> {
    await this.logs.create({
      bookingId: input.bookingId,
      actorId: input.actorId,
      actorName: person(input.actorName),
      role: input.role,
      action: input.action,
      at: input.at ?? new Date(),
    });
  }

  /** Lab staff only. The patient's own downloads are not shown here. */
  async forPatient(userId: string, bookingId: string): Promise<LabReportAccessList> {
    if (!isValidObjectId(bookingId) || !isValidObjectId(userId)) {
      throw AppException.notFound('Booking not found');
    }
    const booking = await this.bookings
      .findOne({ _id: bookingId, patientUserId: new Types.ObjectId(userId) })
      .select('_id')
      .exec();
    if (!booking) throw AppException.notFound('Booking not found');
    const rows = await this.logs
      .find({ bookingId, role: 'lab' })
      .sort({ at: -1 })
      .limit(50)
      .exec();
    return LabReportAccessListSchema.parse({
      items: rows.map((row) => ({
        actorName: row.actorName,
        role: row.role,
        action: row.action,
        bookingId: row.bookingId,
        at: row.at.toISOString(),
      })),
    });
  }

  /** Admin list for one IST day, or the latest rows when no day is given. */
  async forAdmin(query: Record<string, unknown>): Promise<LabReportAccessList> {
    const req = zodCheck(LabReportAccessQuerySchema, {
      ...(typeof query.day === 'string' && query.day ? { day: query.day } : {}),
    });
    const filter: Record<string, unknown> = {};
    if (req.day) {
      const range = dayRange(req.day);
      filter.at = { $gte: range.from, $lt: range.to };
    }
    const rows = await this.logs.find(filter).sort({ at: -1 }).limit(100).exec();
    return LabReportAccessListSchema.parse({
      items: rows.map((row) => ({
        actorName: row.actorName,
        role: row.role,
        action: row.action,
        bookingId: row.bookingId,
        at: row.at.toISOString(),
      })),
    });
  }
}
