import {
  AdminLabListingListSchema,
  AdminLabListingSchema,
  LabModerationRequestSchema,
  LabVisibilitySchema,
  type AdminLabListing,
  type AdminLabListingList,
  type LabVisibility,
} from '@doqto/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account } from '../console-auth/account.schema';
import { Membership } from '../console-auth/organization.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { matchesArea, pinFrom, unrestricted } from '../console-auth/platform-scope';
import { PlatformScopeService } from '../console-auth/platform-scope.service';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import { Lab, LabTest, type LabDocument, type LabTestDocument } from './lab.schema';

/** Emails to the lab owner. Params: the lab or test name, then the reason. */
export const LAB_HIDDEN_EMAIL = 'lab_hidden';
export const LAB_UNHIDDEN_EMAIL = 'lab_unhidden';
export const LAB_TEST_HIDDEN_EMAIL = 'lab_test_hidden';
export const LAB_TEST_UNHIDDEN_EMAIL = 'lab_test_unhidden';

type Hideable = Pick<Lab, 'adminHiddenAt' | 'adminHiddenReason' | 'adminHiddenBy'>;
type Change = { $set: Record<string, unknown> } | { $unset: Record<string, ''> };
interface Entry {
  action: string;
  entity: 'labs' | 'labTests';
  entityId: Types.ObjectId;
  wasHidden: boolean;
  hidden: boolean;
  reason: string;
  unitId: string;
}

/**
 * Doqto takes a lab, or one test, off the public pages with a reason, and puts it back (LB-23).
 * The hide is kept apart from what the lab controls (`isListed`, `active`), so nothing the lab
 * saves can undo it. Bookings already made are left as they are. A person limited to zones reaches
 * only the labs of their zones, or named for them (ZN-03).
 */
@Injectable()
export class LabModerationService {
  private readonly logger = new Logger(LabModerationService.name);

  constructor(
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    @InjectModel(LabTest.name) private readonly tests: Model<LabTest>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    private readonly audit: AuditService,
    private readonly scope: PlatformScopeService,
    private readonly workspaces: WorkspacesService,
  ) {}

  // ---- Doqto ---------------------------------------------------------------------------------

  async list(user: PlatformUser): Promise<AdminLabListingList> {
    const all = await this.labs.find({}).sort({ name: 1 }).limit(1000).exec();
    const labs = await this.inZones(user, all);
    const hidden = await this.tests
      .find({ unitId: { $in: labs.map((l) => l.unitId) }, adminHiddenAt: { $ne: null } })
      .exec();
    const names = await this.staffNames(labs);
    return AdminLabListingListSchema.parse({
      items: labs.map((lab) => ({
        ...summary(lab, names),
        hiddenTestCount: hidden.filter((t) => String(t.unitId) === String(lab.unitId)).length,
      })),
    });
  }

  async one(user: PlatformUser, unitId: string): Promise<AdminLabListing> {
    return this.detail(await this.lab(user, unitId));
  }

  async hideLab(user: PlatformUser, unitId: string, body: unknown): Promise<AdminLabListing> {
    const { reason } = zodCheck(LabModerationRequestSchema, body);
    const lab = await this.lab(user, unitId);
    // The same reason again is a double press: nothing to record or send.
    if (lab.adminHiddenAt && lab.adminHiddenReason === reason) return this.detail(lab);
    const wasHidden = Boolean(lab.adminHiddenAt);
    const saved = await this.changeLab(lab, hide(user, reason, lab));
    await this.record(user, {
      action: 'lab.hide',
      entity: 'labs',
      entityId: lab._id,
      wasHidden,
      hidden: true,
      reason,
      unitId,
    });
    await this.tell(lab.unitId, LAB_HIDDEN_EMAIL, lab.name, reason);
    return this.detail(saved);
  }

  async unhideLab(user: PlatformUser, unitId: string, body: unknown): Promise<AdminLabListing> {
    const { reason } = zodCheck(LabModerationRequestSchema, body);
    const lab = await this.lab(user, unitId);
    if (!lab.adminHiddenAt) return this.detail(lab);
    const saved = await this.changeLab(lab, show());
    await this.record(user, {
      action: 'lab.unhide',
      entity: 'labs',
      entityId: lab._id,
      wasHidden: true,
      hidden: false,
      reason,
      unitId,
    });
    await this.tell(lab.unitId, LAB_UNHIDDEN_EMAIL, lab.name, reason);
    return this.detail(saved);
  }

  async hideTest(
    user: PlatformUser,
    unitId: string,
    testId: string,
    body: unknown,
  ): Promise<AdminLabListing> {
    const { reason } = zodCheck(LabModerationRequestSchema, body);
    const lab = await this.lab(user, unitId);
    const test = await this.test(lab, testId);
    if (test.adminHiddenAt && test.adminHiddenReason === reason) return this.detail(lab);
    const wasHidden = Boolean(test.adminHiddenAt);
    await this.changeTest(test, hide(user, reason, test));
    await this.record(user, {
      action: 'lab.test.hide',
      entity: 'labTests',
      entityId: test._id,
      wasHidden,
      hidden: true,
      reason,
      unitId,
    });
    await this.tell(lab.unitId, LAB_TEST_HIDDEN_EMAIL, test.name, reason);
    return this.detail(lab);
  }

  async unhideTest(
    user: PlatformUser,
    unitId: string,
    testId: string,
    body: unknown,
  ): Promise<AdminLabListing> {
    const { reason } = zodCheck(LabModerationRequestSchema, body);
    const lab = await this.lab(user, unitId);
    const test = await this.test(lab, testId);
    if (!test.adminHiddenAt) return this.detail(lab);
    await this.changeTest(test, show());
    await this.record(user, {
      action: 'lab.test.unhide',
      entity: 'labTests',
      entityId: test._id,
      wasHidden: true,
      hidden: false,
      reason,
      unitId,
    });
    await this.tell(lab.unitId, LAB_TEST_UNHIDDEN_EMAIL, test.name, reason);
    return this.detail(lab);
  }

  // ---- The lab -------------------------------------------------------------------------------

  /** Any member of the lab, whatever the status of its application. */
  async visibility(accountId: string, unitId: string): Promise<LabVisibility> {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'lab') throw AppException.notFound('This service is not a lab');
    const uid = new Types.ObjectId(unitId);
    const [lab, tests] = await Promise.all([
      this.labs.findOne({ unitId: uid }).exec(),
      this.tests.find({ unitId: uid, adminHiddenAt: { $ne: null } }).exec(),
    ]);
    return LabVisibilitySchema.parse({
      hidden: lab ? note(lab) : null,
      hiddenTests: tests.map((t) => ({ testId: String(t._id), name: t.name, ...note(t) })),
    });
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async inZones(user: PlatformUser, labs: LabDocument[]): Promise<LabDocument[]> {
    if (unrestricted(user)) return labs;
    const areas = await this.scope.areas(user);
    return labs.filter((lab) =>
      matchesArea(
        user,
        { unitId: String(lab.unitId), city: lab.city, pincode: pinFrom({ address: lab.address }) },
        areas,
      ),
    );
  }

  /** A lab outside the caller's zones is the same 404 as a missing one. */
  private async lab(user: PlatformUser, unitId: string): Promise<LabDocument> {
    const found = isValidObjectId(unitId)
      ? await this.labs.findOne({ unitId: new Types.ObjectId(unitId) }).exec()
      : null;
    const [lab] = found ? await this.inZones(user, [found]) : [];
    if (!lab) throw AppException.notFound('Lab not found');
    return lab;
  }

  private async test(lab: LabDocument, testId: string): Promise<LabTestDocument> {
    const test = isValidObjectId(testId)
      ? await this.tests.findOne({ _id: new Types.ObjectId(testId), unitId: lab.unitId }).exec()
      : null;
    if (!test) throw AppException.notFound('Test not found');
    return test;
  }

  private async changeLab(lab: LabDocument, change: Change): Promise<LabDocument> {
    const saved = await this.labs.findOneAndUpdate({ _id: lab._id }, change, { new: true }).exec();
    if (!saved) throw AppException.notFound('Lab not found');
    return saved;
  }

  private async changeTest(test: LabTestDocument, change: Change): Promise<void> {
    const saved = await this.tests.findOneAndUpdate({ _id: test._id }, change, { new: true }).exec();
    if (!saved) throw AppException.notFound('Test not found');
  }

  private async record(user: PlatformUser, e: Entry): Promise<void> {
    await this.audit.record({
      actorUserId: user.id,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      before: { hidden: e.wasHidden },
      after: { hidden: e.hidden, reason: e.reason, unitId: e.unitId },
    });
  }

  /** The owner is emailed the reason. A failed email never undoes the change. */
  private async tell(
    unitId: Types.ObjectId,
    templateKey: string,
    name: string,
    reason: string,
  ): Promise<void> {
    try {
      const owners = await this.memberships.find({ unitId, role: 'owner' }).exec();
      const people = await this.accounts
        .find({ _id: { $in: owners.map((m) => m.accountId) } }, { email: 1 })
        .exec();
      for (const person of people) {
        if (!person.email) continue;
        await this.email.send({
          to: person.email,
          templateKey,
          language: 'en',
          params: [name, reason],
        });
      }
    } catch {
      this.logger.warn(`Could not email lab ${String(unitId)} (${templateKey})`);
    }
  }

  private async staffNames(rows: Hideable[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(rows.flatMap((r) => (r.adminHiddenBy ? [String(r.adminHiddenBy)] : []))),
    ];
    if (ids.length === 0) return new Map();
    const accounts = await this.accounts
      .find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }, { name: 1 })
      .exec();
    return new Map(accounts.map((a) => [String(a._id), a.name]));
  }

  private async detail(lab: LabDocument): Promise<AdminLabListing> {
    const tests = await this.tests.find({ unitId: lab.unitId }).sort({ name: 1 }).exec();
    const names = await this.staffNames([lab, ...tests]);
    return AdminLabListingSchema.parse({
      ...summary(lab, names),
      address: lab.address,
      tests: tests.map((t) => ({
        id: String(t._id),
        name: t.name,
        pricePaise: t.pricePaise,
        active: t.active,
        hidden: adminNote(t, names),
      })),
    });
  }
}

/** Hiding again with a new reason keeps the day it was first hidden. */
function hide(user: PlatformUser, reason: string, row: Hideable): Change {
  return {
    $set: {
      adminHiddenAt: row.adminHiddenAt ?? new Date(),
      adminHiddenReason: reason,
      adminHiddenBy: new Types.ObjectId(user.id),
    },
  };
}

function show(): Change {
  return { $unset: { adminHiddenAt: '', adminHiddenReason: '', adminHiddenBy: '' } };
}

function note(row: Hideable) {
  return row.adminHiddenAt
    ? { reason: row.adminHiddenReason ?? '', at: row.adminHiddenAt.toISOString() }
    : null;
}

function adminNote(row: Hideable, names: Map<string, string>) {
  const hidden = note(row);
  return hidden ? { ...hidden, byName: names.get(String(row.adminHiddenBy)) ?? null } : null;
}

function summary(lab: LabDocument, names: Map<string, string>) {
  return {
    unitId: String(lab.unitId),
    name: lab.name,
    city: lab.cityLabel,
    listed: lab.isListed,
    hidden: adminNote(lab, names),
  };
}
