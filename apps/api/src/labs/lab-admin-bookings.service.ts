import {
  LAB_ADMIN_REVEAL_FIELDS,
  LabAdminBookingListQuerySchema,
  LabAdminBookingPageSchema,
  LabAdminBookingSchema,
  LabAdminRevealQuerySchema,
  type LabAdminBooking,
  type LabAdminBookingPage,
  type LabAdminBookingRow,
  type LabAdminRevealField,
  type PlatformPermission,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type FilterQuery } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { zodCheck } from '../common/http/zod-check';
import { AdminViewLog } from '../console-auth/admin-view-log.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { matchesArea, pinFrom, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { maskIndianPhone } from '../pharmacy/pharmacy-admin-order-presenters';
import { Lab, LabBooking, type LabBookingDocument, type LabDocument } from './lab.schema';
import { toLabRefund } from './lab-presenters';

/** The permission each hidden field needs. The name goes with the phone: both identify who to call. */
const NEEDS: Record<LabAdminRevealField, PlatformPermission> = {
  phone: 'pii.phone',
  name: 'pii.phone',
};

export function maskPhone(phone: string): string {
  const masked = maskIndianPhone(phone);
  return masked === phone ? `******${phone.slice(-4)}` : masked;
}

type Shown = ReadonlySet<LabAdminRevealField>;

function toRow(b: LabBookingDocument, labName: string, shown: Shown): LabAdminBookingRow {
  return {
    id: String(b._id),
    code: b.code,
    status: b.status,
    unitId: String(b.unitId),
    labName,
    patientName: shown.has('name') ? b.patientName : '**',
    patientPhone: shown.has('phone') ? b.patientPhone : maskPhone(b.patientPhone),
    mode: b.mode,
    date: b.date,
    window: b.window,
    testCount: b.items.length,
    totalPaise: b.totalPaise,
    createdAt: (b as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}

/**
 * Lab bookings for Doqto support (LB-21). Read only. A person limited to zones sees only the labs
 * whose PIN code is in one of them, or that are named on their account (the pharmacy order rule). A
 * lab with no PIN code in its address is therefore hidden from them. Test names, the home address
 * and the patient's note are never returned.
 */
@Injectable()
export class LabAdminBookingsService {
  constructor(
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(AdminViewLog.name) private readonly viewLogs: Model<AdminViewLog>,
    private readonly scope: PlatformScopeService,
  ) {}

  async list(rawQuery: unknown, viewer: PlatformUser): Promise<LabAdminBookingPage> {
    const q = zodCheck(LabAdminBookingListQuerySchema, rawQuery ?? {});
    const offset = decodeOffset(q.cursor);
    const labs = await this.visibleLabs(viewer);
    const names = new Map(labs.map((l) => [String(l.unitId), l.name]));
    const filter: FilterQuery<LabBooking> = {};
    if (!unrestricted(viewer)) {
      const allowed = q.unitId ? [q.unitId].filter((id) => names.has(id)) : [...names.keys()];
      if (allowed.length === 0) return this.page([], null, 0, labs);
      filter.unitId = { $in: allowed };
    } else if (q.unitId) {
      filter.unitId = q.unitId;
    }
    if (q.status) filter.status = q.status;
    if (q.day) filter.date = q.day;
    const [rows, total] = await Promise.all([
      this.bookings
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(q.limit + 1)
        .exec(),
      this.bookings.countDocuments(filter).exec(),
    ]);
    const hidden: Shown = new Set();
    return this.page(
      rows.slice(0, q.limit).map((b) => toRow(b, names.get(String(b.unitId)) ?? '', hidden)),
      rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
      total,
      labs,
    );
  }

  /**
   * One booking with its timeline. Name and phone stay masked until this caller asks (`reveal`)
   * and their role may see them. Each field revealed writes one view-log row.
   */
  async one(id: string, viewer: PlatformUser, rawQuery: unknown = {}): Promise<LabAdminBooking> {
    const query = zodCheck(LabAdminRevealQuerySchema, rawQuery ?? {});
    const booking = isValidObjectId(id) ? await this.bookings.findById(id).exec() : null;
    if (!booking) throw AppException.notFound('Booking not found');
    const lab = await this.labs.findOne({ unitId: booking.unitId }).exec();
    // Outside the caller's zones is the same 404 as a missing booking.
    if (!unrestricted(viewer)) {
      const areas = await this.scope.areas(viewer);
      if (!labInScope(viewer, String(booking.unitId), lab, areas)) {
        throw AppException.notFound('Booking not found');
      }
    }
    const may = (field: LabAdminRevealField) => (viewer.permissions ?? []).includes(NEEDS[field]);
    const asked = new Set(query.reveal === undefined ? [] : [query.reveal].flat());
    const shown = new Set([...asked].filter(may));
    const at = new Date();
    for (const field of shown) {
      // Logged before the value leaves: a failed write means no reveal.
      await this.viewLogs.create({
        accountId: viewer.id,
        orderId: String(booking._id),
        subject: 'labBooking',
        field,
        at,
      });
    }
    return LabAdminBookingSchema.parse({
      ...toRow(booking, lab?.name ?? '', shown),
      labPhone: lab?.phone ?? null,
      rejectReason: booking.rejectReason ?? null,
      reportUploadedAt: booking.reportUploadedAt?.toISOString() ?? null,
      history: booking.statusHistory.map((h) => ({
        status: h.status,
        at: h.at.toISOString(),
        ...(h.date ? { date: h.date } : {}),
        ...(h.window ? { window: h.window } : {}),
        ...(h.note ? { note: h.note } : {}),
      })),
      revealable: LAB_ADMIN_REVEAL_FIELDS.filter((f) => may(f) && !shown.has(f)),
      // The online payment and its refund (LB-36). No payment or refund ids.
      onlinePayment: booking.onlinePayment
        ? {
            status: booking.onlinePayment.status,
            amountPaise: booking.onlinePayment.amountPaise,
            paidAt: booking.onlinePayment.paidAt?.toISOString() ?? null,
            refund: toLabRefund(booking),
          }
        : null,
    });
  }

  private async visibleLabs(viewer: PlatformUser): Promise<LabDocument[]> {
    const all = await this.labs.find({}).select('unitId name address').sort({ name: 1 }).exec();
    if (unrestricted(viewer)) return all;
    const areas = await this.scope.areas(viewer);
    return all.filter((l) => labInScope(viewer, String(l.unitId), l, areas));
  }

  private page(
    items: LabAdminBookingRow[],
    nextCursor: string | null,
    total: number,
    labs: LabDocument[],
  ): LabAdminBookingPage {
    return LabAdminBookingPageSchema.parse({
      items,
      nextCursor,
      total,
      labs: labs.map((l) => ({ unitId: String(l.unitId), name: l.name })),
    });
  }
}

/** A lab has no zone of its own: its place is the PIN code written in its listed address. */
export function labInScope(
  viewer: PlatformUser,
  unitId: string,
  lab: Pick<LabDocument, 'address'> | null,
  areas: Awaited<ReturnType<PlatformScopeService['areas']>>,
): boolean {
  return matchesArea(viewer, { unitId, pincode: pinFrom({ address: lab?.address }) }, areas);
}
