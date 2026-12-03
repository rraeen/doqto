import {
  LabCollectionRequestSchema,
  LabEmailAudienceRequestSchema,
  LabHoursRequestSchema,
  LabPauseRequestSchema,
  LabReviewRequestSchema,
  UpdateLabPublicRequestSchema,
  checkUnitProfile,
  windowInsideHours,
  type LabSettings,
} from '@doqto/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { storeOrReject, type UploadedBlob } from '../common/http/upload';
import { zodCheck } from '../common/http/zod-check';
import { istDate } from '../common/time/ist';
import { Unit, type UnitDocument } from '../console-auth/organization.schema';
import { requireOwner, WorkspacesService } from '../console-auth/workspaces.service';
import { EXTENSION_BY_TYPE, STORAGE_PROVIDER, type StorageProvider } from '../integrations';
import { LAB_SLOT_STATUSES } from './lab-booking-rules';
import { Lab, LabBooking, type LabDocument } from './lab.schema';

/**
 * The lab's public details and the rules for a day (LB-04 to LB-08). Name, address and the NABL
 * claim wait for Doqto. Phone, photo, about text, hours, collection and the pause switch apply at
 * once. Only the owner can change them.
 */
@Injectable()
export class LabSettingsService {
  constructor(
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
  ) {}

  private async owned(accountId: string, unitId: string): Promise<{ lab: LabDocument; unit: UnitDocument }> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    requireOwner(ws);
    if (ws.status !== 'verified') {
      throw AppException.forbidden('The lab opens once Doqto approves your application');
    }
    const [lab, unit] = await Promise.all([
      this.labs.findOne({ unitId: new Types.ObjectId(unitId) }).exec(),
      this.units.findById(unitId).exec(),
    ]);
    if (!lab || !unit) throw AppException.notFound('Lab not found');
    return { lab, unit };
  }

  async get(accountId: string, unitId: string): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    return this.present(lab, unit);
  }

  async updatePublic(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(UpdateLabPublicRequestSchema, raw);
    if (input.phone !== undefined) lab.phone = input.phone ?? undefined;
    if (input.about !== undefined) lab.about = input.about ?? undefined;
    await lab.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.profile.public',
      entity: 'labs',
      entityId: lab._id,
      after: { phone: lab.phone ?? null, about: Boolean(lab.about) },
    });
    return this.present(lab, unit);
  }

  async uploadPhoto(
    accountId: string,
    unitId: string,
    file: UploadedBlob,
  ): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const ext = EXTENSION_BY_TYPE[file.mimetype] ?? 'bin';
    const stored = await storeOrReject(() =>
      this.storage.putPublic({
        key: `labs/${unitId}/photo-${Date.now()}.${ext}`,
        body: file.buffer,
        contentType: file.mimetype,
      }),
    );
    lab.photoKey = stored.key;
    lab.photoUrl = stored.url;
    await lab.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.profile.photo',
      entity: 'labs',
      entityId: lab._id,
      after: { photo: true },
    });
    return this.present(lab, unit);
  }

  /** Name, address and the NABL claim. Patients keep the old values until Doqto approves. */
  async submitReview(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(LabReviewRequestSchema, raw);
    const profile = {
      ...(unit.profile ?? {}),
      labName: input.name,
      address: input.address,
      nablAccredited: input.nablAccredited,
    };
    const checked = checkUnitProfile('lab', profile);
    if (!checked.ok) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: checked.issues,
      });
    }
    const same =
      input.name === lab.name &&
      input.address === lab.address &&
      input.nablAccredited === lab.nablAccredited;
    if (same) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Nothing was changed', {
        issues: [{ path: 'name', message: 'Nothing was changed' }],
      });
    }
    unit.pendingChange = {
      profile: checked.profile,
      submittedAt: new Date(),
      status: 'pending',
    };
    unit.markModified('pendingChange');
    await unit.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.profile.review',
      entity: 'unit',
      entityId: unit._id,
      after: { name: input.name, nablAccredited: input.nablAccredited },
    });
    return this.present(lab, unit);
  }

  async saveHours(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(LabHoursRequestSchema, raw);
    lab.hours = input.hours;
    lab.closedDates = [...new Set(input.closedDates)].sort();
    lab.markModified('hours');
    await lab.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.hours',
      entity: 'labs',
      entityId: lab._id,
      after: { sessions: lab.hours.length, closedDates: lab.closedDates.length },
    });
    return this.present(lab, unit);
  }

  async saveCollection(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(LabCollectionRequestSchema, raw);
    lab.homeCollection = input.homeCollection;
    lab.homePins = [...new Set(input.homePins)];
    lab.capacity = input.capacity;
    lab.noticeHours = input.noticeHours;
    lab.markModified('capacity');
    unit.profile = { ...(unit.profile ?? {}), homeCollection: input.homeCollection };
    unit.markModified('profile');
    await Promise.all([lab.save(), unit.save()]);
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.collection',
      entity: 'labs',
      entityId: lab._id,
      after: { homeCollection: lab.homeCollection, pins: lab.homePins.length },
    });
    return this.present(lab, unit);
  }

  async savePause(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(LabPauseRequestSchema, raw);
    lab.paused = input.paused;
    lab.resumeOn = input.paused ? (input.resumeOn ?? undefined) : undefined;
    await lab.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.pause',
      entity: 'labs',
      entityId: lab._id,
      after: { paused: lab.paused, resumeOn: lab.resumeOn ?? null },
    });
    return this.present(lab, unit);
  }

  async saveEmails(accountId: string, unitId: string, raw: unknown): Promise<LabSettings> {
    const { lab, unit } = await this.owned(accountId, unitId);
    const input = zodCheck(LabEmailAudienceRequestSchema, raw);
    lab.notifyStaff = input.notifyStaff;
    await lab.save();
    await this.audit.record({
      actorUserId: accountId,
      action: 'lab.emails',
      entity: 'labs',
      entityId: lab._id,
      after: { notifyStaff: lab.notifyStaff },
    });
    return this.present(lab, unit);
  }

  private async present(lab: LabDocument, unit: UnitDocument): Promise<LabSettings> {
    const today = istDate();
    const open = await this.bookings
      .find(
        {
          unitId: lab.unitId,
          status: { $in: [...LAB_SLOT_STATUSES] },
          date: { $gte: today },
        },
        { code: 1, date: 1, window: 1 },
      )
      .limit(200)
      .exec();
    const pending = unit.pendingChange;
    const proposed = pending?.profile ?? {};
    return {
      name: lab.name,
      address: lab.address,
      nablAccredited: lab.nablAccredited,
      phone: lab.phone ?? null,
      about: lab.about ?? null,
      photoUrl: lab.photoUrl ?? null,
      pending: pending
        ? {
            name: String(proposed.labName ?? lab.name),
            address: String(proposed.address ?? lab.address),
            nablAccredited: proposed.nablAccredited === true,
            status: pending.status,
            reviewNote: pending.status === 'rejected' ? (pending.reviewNote ?? null) : null,
          }
        : null,
      hours: lab.hours ?? [],
      closedDates: lab.closedDates ?? [],
      homeCollection: lab.homeCollection,
      homePins: lab.homePins ?? [],
      capacity: {
        morning: lab.capacity?.morning ?? null,
        afternoon: lab.capacity?.afternoon ?? null,
        evening: lab.capacity?.evening ?? null,
      },
      noticeHours: lab.noticeHours ?? 2,
      paused: lab.paused === true,
      resumeOn: lab.resumeOn ?? null,
      notifyStaff: lab.notifyStaff !== false,
      outsideHours: open
        .filter(
          (b) =>
            (lab.closedDates ?? []).includes(b.date) ||
            !windowInsideHours(lab.hours ?? [], b.date, b.window),
        )
        .slice(0, 20)
        .map((b) => ({ code: b.code, date: b.date, window: b.window })),
    };
  }
}
