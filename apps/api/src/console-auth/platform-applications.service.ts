import {
  ApplicationDecisionRequestSchema,
  UNIT_STATUSES,
  type ApplicationCounts,
  type ApplicationDecisionRequest,
  type ApplicationDetail,
  type ApplicationList,
  type ApplicationSummary,
  type UnitStatus,
  type WorkspaceType,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account } from './account.schema';
import type { PlatformUser } from './platform-auth.guard';
import { cityFrom, matchesArea, pinFrom, unrestricted, type ScopedUser } from './platform-scope';
import { PlatformScopeService } from './platform-scope.service';
import { Organization, Unit, type UnitDocument } from './organization.schema';
import { UnitPublishingService } from './unit-publishing.service';
import { ADMIN_DELETABLE, UnitRemovalService } from './unit-removal.service';

/** The review of provider applications by the Doqto team. */
@Injectable()
export class PlatformApplicationsService {
  constructor(
    @InjectModel(Unit.name) private readonly units: Model<Unit>,
    @InjectModel(Organization.name) private readonly organizations: Model<Organization>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly removal: UnitRemovalService,
    private readonly audit: AuditService,
    private readonly publishing: UnitPublishingService,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  /** Applications with this status (or all submitted ones), newest submission first. */
  async list(
    filter: { status?: UnitStatus; kind?: WorkspaceType },
    viewer?: PlatformUser,
  ): Promise<ApplicationList> {
    // A draft was never submitted, so it is not something to review.
    const query: Record<string, unknown> = { status: { $ne: 'draft' } };
    if (filter.status) query.status = filter.status;
    if (filter.kind) query.kind = filter.kind;
    if (!unrestricted(viewer)) return this.scopedList(query, viewer!);
    const [units, grouped] = await Promise.all([
      this.units.find(query).sort({ submittedAt: -1, createdAt: -1 }).limit(200).exec(),
      this.units.aggregate<{ _id: UnitStatus; n: number }>([
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
    ]);
    const counts = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0])) as ApplicationCounts;
    for (const g of grouped) counts[g._id] = g.n;
    return { items: await this.summaries(units), counts };
  }

  async detail(unitId: string, viewer?: PlatformUser): Promise<ApplicationDetail> {
    const unit = await this.find(unitId);
    if (!(await this.allows(viewer, unit))) throw AppException.notFound('Application not found');
    const [summary] = await this.summaries([unit]);
    const org = await this.organizations.findById(unit.organizationId).exec();
    const siblingRows = await this.units
      .find({
        organizationId: unit.organizationId,
        _id: { $ne: unit._id },
        status: { $ne: 'draft' },
      })
      .exec();
    const siblings: UnitDocument[] = [];
    for (const row of siblingRows) if (await this.allows(viewer, row)) siblings.push(row);
    return {
      ...summary!,
      profile: unit.profile ?? {},
      reviewNote: unit.reviewNote ?? null,
      organization: { id: unit.organizationId.toHexString(), name: org?.name ?? unit.name },
      siblings: siblings.map((u) => ({
        id: u._id.toHexString(),
        kind: u.kind,
        name: u.name,
        status: u.status,
      })),
    };
  }

  /**
   * Approves, sends back for changes, or rejects an application. Every decision is written to the
   * audit log with who made it. Approving needs an application waiting for review. Sending back or
   * rejecting also works on an approved one (to take a doctor off the site), but never on one that
   * was already sent back or rejected, so two reviewers cannot override each other by accident.
   */
  async decide(
    reviewer: { id: string },
    unitId: string,
    input: ApplicationDecisionRequest,
  ): Promise<ApplicationDetail> {
    const decision = zodCheck(ApplicationDecisionRequestSchema, input);
    const unit = await this.find(unitId);
    if (!(await this.allows(reviewer, unit))) throw AppException.notFound('Application not found');
    const next: UnitStatus =
      decision.decision === 'approve'
        ? 'verified'
        : decision.decision === 'request_changes'
          ? 'changes_requested'
          : 'rejected';
    const note = decision.decision === 'approve' ? undefined : decision.note;
    // An application the patient listing cannot be built from is sent back, not approved.
    if (decision.decision === 'approve') this.publishing.assertPublishable(unit);
    const set: Record<string, unknown> = {
      status: next,
      reviewedAt: new Date(),
      reviewedBy: new Types.ObjectId(reviewer.id),
    };
    if (note) set.reviewNote = note;
    const updated = await this.units
      .findOneAndUpdate(
        {
          _id: unit._id,
          status: { $in: decision.decision === 'approve' ? ['pending'] : ['pending', 'verified'] },
        },
        note ? { $set: set } : { $set: set, $unset: { reviewNote: '' } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This application cannot be decided in its current state.',
        { status: unit.status },
      );
    }
    const org = await this.organizations.findById(updated.organizationId).exec();
    try {
      if (org) await this.publishing.sync(updated, org.ownerAccountId);
    } catch (e) {
      // Never leave an application approved that is not on the site: put it back in the queue.
      await this.units
        .updateOne(
          { _id: unit._id },
          { $set: { status: 'pending' }, $unset: { reviewedAt: '', reviewedBy: '' } },
        )
        .exec();
      throw e;
    }
    await this.audit.record({
      actorUserId: reviewer.id,
      action: `application.${decision.decision}`,
      entity: 'unit',
      entityId: unit._id,
      before: { status: unit.status },
      after: { status: next, kind: unit.kind },
    });
    return this.detail(unitId);
  }

  /**
   * Deletes a rejected Hospital / Clinic, lab or pharmacy application for good. Only after
   * rejection (an approved one must be rejected first), and refused while it is still in use.
   */
  async remove(reviewer: { id: string }, unitId: string): Promise<{ deleted: true }> {
    const unit = await this.find(unitId);
    if (!(await this.allows(reviewer, unit))) throw AppException.notFound('Application not found');
    await this.removal.remove(reviewer, unit, ADMIN_DELETABLE, 'admin');
    return { deleted: true };
  }

  private async scopedList(
    query: Record<string, unknown>,
    viewer: PlatformUser,
  ): Promise<ApplicationList> {
    // No scope service means no known areas: a limited person sees nothing, never everything.
    const areas = this.scope ? await this.scope.areas(viewer) : [];
    const units = (
      await this.units.find(query).sort({ submittedAt: -1, createdAt: -1 }).exec()
    ).filter((u) =>
      matchesArea(
        viewer,
        { unitId: u._id.toHexString(), pincode: pinFrom(u.profile), city: cityFrom(u.profile) },
        areas,
      ),
    );
    const counts = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0])) as ApplicationCounts;
    for (const u of units) if (counts[u.status] !== undefined) counts[u.status] += 1;
    return { items: await this.summaries(units.slice(0, 200)), counts };
  }

  private async allows(
    viewer: ({ id: string } & ScopedUser) | undefined,
    unit: UnitDocument,
  ): Promise<boolean> {
    if (unrestricted(viewer)) return true;
    const areas = this.scope ? await this.scope.areas(viewer) : [];
    return matchesArea(
      viewer,
      { unitId: unit._id.toHexString(), pincode: pinFrom(unit.profile), city: cityFrom(unit.profile) },
      areas,
    );
  }

  private async find(unitId: string): Promise<UnitDocument> {
    if (!Types.ObjectId.isValid(unitId)) throw AppException.notFound('Application not found');
    const unit = await this.units.findById(unitId).exec();
    if (!unit) throw AppException.notFound('Application not found');
    return unit;
  }

  private async summaries(units: UnitDocument[]): Promise<ApplicationSummary[]> {
    const orgs = await this.organizations
      .find({ _id: { $in: units.map((u) => u.organizationId) } })
      .exec();
    const owners = await this.accounts
      .find({ _id: { $in: orgs.map((o) => o.ownerAccountId) } }, { name: 1, email: 1, phone: 1 })
      .exec();
    const orgById = new Map(orgs.map((o) => [o._id.toHexString(), o]));
    const ownerById = new Map(owners.map((a) => [a._id.toHexString(), a]));
    return units.map((u) => {
      const owner = ownerById.get(
        orgById.get(u.organizationId.toHexString())?.ownerAccountId.toHexString() ?? '',
      );
      return {
        id: u._id.toHexString(),
        kind: u.kind,
        name: u.name,
        status: u.status,
        submittedAt: u.submittedAt?.toISOString() ?? null,
        reviewedAt: u.reviewedAt?.toISOString() ?? null,
        applicant: {
          name: owner?.name ?? '',
          email: owner?.email ?? null,
          phone: owner?.phone ?? null,
        },
      };
    });
  }
}
