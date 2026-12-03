import {
  LAB_PROBLEM_WINDOW_DAYS,
  LabProblemListQuerySchema,
  ReportLabProblemRequestSchema,
  ResolveLabProblemRequestSchema,
  type LabBookingProblems,
  type LabProblem as LabProblemDto,
  type LabProblemList,
  type LabProblemPage,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type FilterQuery } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { requirePermission, WorkspacesService } from '../console-auth/workspaces.service';
import { labInScope } from './lab-admin-bookings.service';
import { LabProblem, type LabProblemDocument } from './lab-problem.schema';
import { Lab, LabBooking, type LabBookingDocument } from './lab.schema';

const LAB_LIST_MAX = 100;
const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

function toDto(p: LabProblemDocument): LabProblemDto {
  return {
    id: p._id.toHexString(),
    bookingId: p.bookingId.toHexString(),
    bookingCode: p.bookingCode,
    unitId: p.unitId.toHexString(),
    labName: p.labName,
    kind: p.kind,
    status: p.status,
    openedAt: (p as unknown as { createdAt: Date }).createdAt.toISOString(),
    resolutionNote: p.resolutionNote ?? null,
    resolvedAt: p.resolvedAt ? p.resolvedAt.toISOString() : null,
  };
}

/** The last moment a problem can be reported; `null` unless the booking is completed or expired. */
function reportDeadline(b: LabBookingDocument): Date | null {
  if (b.status !== 'completed' && b.status !== 'expired') return null;
  const closed = [...b.statusHistory].reverse().find((h) => h.status === b.status)?.at;
  return closed ? new Date(closed.getTime() + LAB_PROBLEM_WINDOW_DAYS * 86_400_000) : null;
}

/**
 * Problems reported on lab bookings (LB-22), following the pharmacy dispute flow (PH-51) without
 * a refund: the patient names one fixed reason within the window, one report stays open per booking
 * and reason, Doqto support closes it once with a note, and the lab sees the outcome.
 */
@Injectable()
export class LabProblemsService {
  constructor(
    @InjectModel(LabProblem.name) private readonly problems: Model<LabProblem>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    private readonly workspaces: WorkspacesService,
    private readonly scope: PlatformScopeService,
    private readonly audit: AuditService,
  ) {}

  // ---- the patient ---------------------------------------------------------------------------

  async forPatient(
    userId: string,
    bookingId: string,
    now = new Date(),
  ): Promise<LabBookingProblems> {
    return this.view(await this.owned(userId, bookingId), now);
  }

  async report(
    userId: string,
    bookingId: string,
    body: unknown,
    now = new Date(),
  ): Promise<LabBookingProblems> {
    const input = zodCheck(ReportLabProblemRequestSchema, body);
    const booking = await this.owned(userId, bookingId);
    const until = reportDeadline(booking);
    if (!until) throw conflict('A problem can be reported once the booking is completed or expired');
    if (now > until) {
      throw conflict(`A problem must be reported within ${LAB_PROBLEM_WINDOW_DAYS} days`);
    }
    const lab = await this.labs.findById(booking.labId, { name: 1 }).exec();
    try {
      await this.problems.create({
        bookingId: booking._id,
        bookingCode: booking.code,
        unitId: booking.unitId,
        labName: lab?.name ?? 'Lab',
        userId: booking.patientUserId,
        kind: input.kind,
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('You already reported this problem on this booking');
      }
      throw e;
    }
    return this.view(booking, now);
  }

  private async owned(userId: string, id: string): Promise<LabBookingDocument> {
    const found = isValidObjectId(id)
      ? await this.bookings.findOne({ _id: id, patientUserId: new Types.ObjectId(userId) }).exec()
      : null;
    if (!found) throw AppException.notFound('Booking not found');
    return found;
  }

  private async view(booking: LabBookingDocument, now: Date): Promise<LabBookingProblems> {
    const rows = await this.problems
      .find({ bookingId: booking._id })
      .sort({ createdAt: -1, _id: -1 })
      .exec();
    const until = reportDeadline(booking);
    return {
      items: rows.map(toDto),
      reportUntil: until && now <= until ? until.toISOString() : null,
    };
  }

  // ---- the lab -------------------------------------------------------------------------------

  async forLab(accountId: string, unitId: string): Promise<LabProblemList> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    requirePermission(ws, 'bookings');
    const rows = await this.problems
      .find({ unitId: new Types.ObjectId(unitId) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(LAB_LIST_MAX)
      .exec();
    return { items: rows.map(toDto) };
  }

  // ---- Doqto support -------------------------------------------------------------------------

  async list(rawQuery: unknown, viewer: PlatformUser): Promise<LabProblemPage> {
    const q = zodCheck(LabProblemListQuerySchema, rawQuery ?? {});
    const offset = decodeOffset(q.cursor);
    const filter: FilterQuery<LabProblem> = q.status ? { status: q.status } : {};
    if (!unrestricted(viewer)) {
      const [labs, areas] = await Promise.all([
        this.labs.find({}).select('unitId address').exec(),
        this.scope.areas(viewer),
      ]);
      const mine = labs.filter((l) => labInScope(viewer, String(l.unitId), l, areas));
      if (mine.length === 0) return { items: [], nextCursor: null, total: 0 };
      filter.unitId = { $in: mine.map((l) => l.unitId) };
    }
    const [rows, total] = await Promise.all([
      this.problems
        .find(filter)
        // Open reports are worked oldest first; closed ones newest first.
        .sort(q.status === 'open' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.problems.countDocuments(filter).exec(),
    ]);
    return {
      items: rows.slice(0, q.limit).map(toDto),
      nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
    };
  }

  async one(id: string, viewer: PlatformUser): Promise<LabProblemDto> {
    return toDto(await this.findFor(id, viewer));
  }

  /** Closes an open report, once, with the note the lab and the patient will read. */
  async resolve(
    admin: PlatformUser,
    id: string,
    body: unknown,
    now = new Date(),
  ): Promise<LabProblemDto> {
    const input = zodCheck(ResolveLabProblemRequestSchema, body);
    const before = await this.findFor(id, admin);
    const claimed = await this.problems
      .findOneAndUpdate(
        { _id: before._id, status: 'open' },
        {
          $set: {
            status: input.outcome,
            resolutionNote: input.note,
            resolvedAt: now,
            resolvedBy: new Types.ObjectId(admin.id),
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) throw conflict('This report is already closed');
    await this.audit.record({
      actorUserId: admin.id,
      action: 'lab.problem_resolve',
      entity: 'labProblem',
      entityId: claimed._id,
      before: { status: 'open' },
      after: {
        status: claimed.status,
        code: claimed.bookingCode,
        kind: claimed.kind,
        note: input.note,
      },
    });
    return toDto(claimed);
  }

  /** A report the caller may act on. Outside their zones it is the same 404 as a missing one. */
  private async findFor(id: string, viewer: PlatformUser): Promise<LabProblemDocument> {
    const found = isValidObjectId(id) ? await this.problems.findById(id).exec() : null;
    if (!found) throw AppException.notFound('Report not found');
    if (!unrestricted(viewer)) {
      const lab = await this.labs.findOne({ unitId: found.unitId }, { address: 1 }).exec();
      const areas = await this.scope.areas(viewer);
      if (!labInScope(viewer, String(found.unitId), lab, areas)) {
        throw AppException.notFound('Report not found');
      }
    }
    return found;
  }
}
