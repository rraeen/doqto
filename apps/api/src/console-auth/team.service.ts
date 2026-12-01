import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  INVITE_TTL_DAYS,
  normalizePlatformRoles,
  platformPermissionsFor,
  TeamDisableSchema,
  TeamListQuerySchema,
  TeamInviteAcceptSchema,
  TeamInviteRequestSchema,
  TeamMemberUpdateSchema,
  type PlatformRole,
  type PlatformScope,
  type TeamInviteCreated,
  type TeamInvitePreview,
  type TeamList,
  type TeamMember,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { PharmacyOrder, type PharmacyOrderDocument } from '../pharmacy/pharmacy-order.schema';
import { AccountSessionService } from './account-session.service';
import { Account, type AccountDocument } from './account.schema';
import { PasswordService } from './password.service';
import { TeamInvite, type TeamInviteDocument } from './team-invite.schema';

type InviteReason =
  | 'INVITE_USED'
  | 'INVITE_EXPIRED'
  | 'INVITE_CANCELLED'
  | 'INVITE_PENDING'
  | 'IDENTIFIER_TAKEN'
  | 'LAST_SUPER_ADMIN'
  | 'OPEN_DELIVERIES'
  | 'NOT_A_DELIVERY_PERSON'
  | 'SAME_PERSON'
  | 'ALREADY_DISABLED'
  | 'ORDER_CHANGED';

const conflict = (message: string, reason: InviteReason) =>
  new AppException(HttpStatus.CONFLICT, 'CONFLICT', message, { reason });

const ALL_SCOPE: PlatformScope = { mode: 'all', zoneIds: [], shopUnitIds: [] };
const DAY_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokensMatch(stored: string, presented: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(hashToken(presented));
  return a.length === b.length && timingSafeEqual(a, b);
}

function storedScope(roles: readonly string[], scope: PlatformScope): PlatformScope {
  if (roles.includes('super_admin') || scope.mode === 'all') return { ...ALL_SCOPE };
  return { mode: 'scoped', zoneIds: [...scope.zoneIds], shopUnitIds: [...scope.shopUnitIds] };
}

function splitIdentifier(identifier: string): { identifier: string; channel: 'email' | 'phone' } {
  if (identifier.includes('@')) return { identifier: identifier.toLowerCase(), channel: 'email' };
  return { identifier, channel: 'phone' };
}

function flagged(roles: readonly string[], scope: PlatformScope): boolean {
  return (
    !roles.includes('super_admin') &&
    scope.mode === 'scoped' &&
    scope.zoneIds.length === 0 &&
    scope.shopUnitIds.length === 0
  );
}

/** Invites onto the Doqto team, and the list a super admin sees. */
@Injectable()
export class TeamService {
  constructor(
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(TeamInvite.name) private readonly invites: Model<TeamInvite>,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    private readonly sessions: AccountSessionService,
  ) {}

  async invite(actorId: string, body: unknown): Promise<TeamInviteCreated> {
    const input = zodCheck(TeamInviteRequestSchema, body);
    const who = splitIdentifier(input.identifier);
    const roles = normalizePlatformRoles(input.roles);
    const scope = storedScope(roles, input.scope);
    const pending = await this.invites
      .findOne({ identifier: who.identifier, usedAt: { $exists: false }, cancelledAt: { $exists: false } })
      .exec();
    if (pending) throw conflict('An invite for that person is already waiting', 'INVITE_PENDING');
    const token = randomBytes(32).toString('base64url');
    let doc: TeamInviteDocument;
    try {
      doc = await this.invites.create({
        identifier: who.identifier,
        channel: who.channel,
        roles,
        scope,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * DAY_MS),
        createdBy: new Types.ObjectId(actorId),
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('An invite for that person is already waiting', 'INVITE_PENDING');
      }
      throw e;
    }
    await this.audit.record({
      actorUserId: actorId,
      action: 'team.invite.create',
      entity: 'teamInvite',
      entityId: doc._id,
      after: { roles, scope },
    });
    return this.created(doc, roles, token);
  }

  async preview(token: string): Promise<TeamInvitePreview> {
    const doc = await this.findByToken(token);
    this.open(doc);
    return { roles: doc.roles, expiresAt: doc.expiresAt.toISOString() };
  }

  async accept(body: unknown): Promise<{ id: string }> {
    const input = zodCheck(TeamInviteAcceptSchema, body);
    const doc = await this.findByToken(input.token);
    this.open(doc);
    const existing = await this.accounts
      .findOne(doc.channel === 'email' ? { email: doc.identifier } : { phone: doc.identifier })
      .exec();
    if (existing) throw conflict('That email or phone already has an account', 'IDENTIFIER_TAKEN');
    const claimed = await this.invites
      .updateOne(
        {
          _id: doc._id,
          usedAt: { $exists: false },
          cancelledAt: { $exists: false },
          expiresAt: { $gt: new Date() },
        },
        { $set: { usedAt: new Date() } },
      )
      .exec();
    if (!claimed.matchedCount) {
      this.open(await this.invites.findById(doc._id).exec());
      throw conflict('This invite has already been used', 'INVITE_USED');
    }
    let account: AccountDocument;
    try {
      account = await this.accounts.create({
        name: input.name,
        ...(doc.channel === 'email' ? { email: doc.identifier } : { phone: doc.identifier }),
        passwordHash: await this.passwords.hash(input.password),
        contactVerifiedAt: new Date(),
        mustChangePassword: false,
        platformRoles: doc.roles,
        platformScope: doc.scope,
      });
    } catch (e) {
      // The invite was claimed above; no account exists, so give it back rather than lock the
      // invitee out. Only a failed create reaches here, so nothing is left half done.
      await this.invites.updateOne({ _id: doc._id }, { $unset: { usedAt: '' } }).exec();
      if ((e as { code?: number }).code === 11000) {
        throw conflict('That email or phone already has an account', 'IDENTIFIER_TAKEN');
      }
      throw e;
    }
    await this.invites.updateOne({ _id: doc._id }, { $set: { usedByAccountId: account._id } }).exec();
    await this.audit.record({
      actorUserId: account._id.toHexString(),
      action: 'team.invite.accept',
      entity: 'teamInvite',
      entityId: doc._id,
      after: { roles: doc.roles },
    });
    return { id: account._id.toHexString() };
  }

  async resend(actorId: string, id: string): Promise<TeamInviteCreated> {
    const doc = await this.byId(id);
    if (doc.usedAt) throw conflict('This invite has already been used', 'INVITE_USED');
    if (doc.cancelledAt) throw conflict('This invite was cancelled', 'INVITE_CANCELLED');
    const token = randomBytes(32).toString('base64url');
    doc.tokenHash = hashToken(token);
    doc.expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * DAY_MS);
    await doc.save();
    await this.audit.record({
      actorUserId: actorId,
      action: 'team.invite.resend',
      entity: 'teamInvite',
      entityId: doc._id,
      after: { roles: doc.roles },
    });
    return this.created(doc, doc.roles, token);
  }

  async cancel(actorId: string, id: string): Promise<{ cancelled: true }> {
    const doc = await this.byId(id);
    if (doc.usedAt) throw conflict('This invite has already been used', 'INVITE_USED');
    if (doc.cancelledAt) throw conflict('This invite was cancelled', 'INVITE_CANCELLED');
    doc.cancelledAt = new Date();
    await doc.save();
    await this.audit.record({
      actorUserId: actorId,
      action: 'team.invite.cancel',
      entity: 'teamInvite',
      entityId: doc._id,
      after: { roles: doc.roles },
    });
    return { cancelled: true };
  }

  async update(actorId: string, id: string, body: unknown): Promise<TeamMember> {
    const input = zodCheck(TeamMemberUpdateSchema, body);
    if (!Types.ObjectId.isValid(id)) throw AppException.notFound('Team member not found');
    const account = await this.accounts.findById(id).exec();
    if (!account) throw AppException.notFound('Team member not found');
    const beforeRoles = normalizePlatformRoles([
      ...(account.platformRole ? [account.platformRole] : []),
      ...(account.platformRoles ?? []),
    ]);
    const beforeScope = beforeRoles.includes('super_admin')
      ? { ...ALL_SCOPE }
      : (account.platformScope ?? { mode: 'scoped' as const, zoneIds: [], shopUnitIds: [] });
    const roles = normalizePlatformRoles(input.roles);
    const scope = storedScope(roles, input.scope);
    if (beforeRoles.includes('super_admin') && !roles.includes('super_admin')) {
      const active = await this.accounts.find({ status: 'active' }).exec();
      const others = active.filter(
        (item) =>
          item._id.toHexString() !== id &&
          normalizePlatformRoles([
            ...(item.platformRole ? [item.platformRole] : []),
            ...(item.platformRoles ?? []),
          ]).includes('super_admin'),
      );
      if (others.length === 0) {
        throw conflict('You cannot remove the last super admin', 'LAST_SUPER_ADMIN');
      }
    }
    const keepLegacy = roles.includes('super_admin');
    await this.accounts
      .updateOne(
        { _id: account._id },
        keepLegacy
          ? { $set: { platformRoles: roles, platformScope: scope } }
          : { $set: { platformRoles: roles, platformScope: scope }, $unset: { platformRole: '' } },
      )
      .exec();
    account.platformRoles = roles;
    account.platformScope = scope;
    if (!keepLegacy) delete account.platformRole;
    await this.audit.record({
      actorUserId: actorId,
      action: 'team.member.update',
      entity: 'account',
      entityId: account._id,
      before: { roles: beforeRoles, scope: beforeScope },
      after: { roles, scope },
    });
    return this.member(account);
  }

  async disable(actorId: string, id: string, body: unknown): Promise<TeamMember> {
    const input = zodCheck(TeamDisableSchema, body);
    if (!Types.ObjectId.isValid(id)) throw AppException.notFound('Team member not found');
    const account = await this.accounts.findById(id).exec();
    if (!account) throw AppException.notFound('Team member not found');
    if (account.status === 'suspended') {
      throw conflict('This person is already disabled', 'ALREADY_DISABLED');
    }
    const roles = this.rolesOf(account);
    if (roles.includes('super_admin') && (await this.otherSuperAdmins(id)).length === 0) {
      throw conflict('You cannot disable the last super admin', 'LAST_SUPER_ADMIN');
    }
    const open = await this.orders
      .find({ deliveryStaffId: account._id, status: 'out_for_delivery' })
      .exec();
    const moving = input.release === true || input.reassignTo !== undefined;
    if (open.length === 0) {
      if (moving) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'There is no open delivery to move',
        );
      }
    } else if (!moving) {
      throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'Open deliveries must be moved first', {
        reason: 'OPEN_DELIVERIES',
        orders: open.map((order) => ({ id: order._id.toHexString(), number: order.number })),
      });
    } else if (input.reassignTo) {
      await this.moveTo(actorId, account, open, input.reassignTo);
    } else {
      await this.returnToQueue(actorId, account, open);
    }
    await this.accounts.updateOne({ _id: account._id }, { $set: { status: 'suspended' } }).exec();
    account.status = 'suspended';
    await this.sessions.revokeAll(id);
    await this.audit.record({
      actorUserId: actorId,
      action: 'team.member.disable',
      entity: 'account',
      entityId: account._id,
      before: { status: 'active', roles },
      after: { status: 'suspended', roles },
    });
    return this.member(account);
  }

  async list(query: unknown = {}): Promise<TeamList> {
    const input = zodCheck(TeamListQuerySchema, query);
    const filtering =
      input.role !== undefined || input.zoneId !== undefined || input.permission !== undefined;
    const [members, invites] = await Promise.all([
      this.accounts
        .find({
          $or: [{ platformRole: 'admin' }, { 'platformRoles.0': { $exists: true } }],
          ...(filtering ? { status: 'active' } : {}),
        })
        .exec(),
      this.invites.find({ usedAt: { $exists: false }, cancelledAt: { $exists: false } }).exec(),
    ]);
    const visible = members.filter((account) => {
      const roles = this.rolesOf(account);
      if (input.role && !roles.includes(input.role)) return false;
      if (input.permission && !platformPermissionsFor(roles).includes(input.permission)) return false;
      if (input.zoneId && !this.coversZone(account, roles, input.zoneId)) return false;
      return true;
    });
    return {
      members: visible.map((account) => this.member(account)),
      invites: invites.map((invite) => ({
        id: invite._id.toHexString(),
        identifier: invite.identifier,
        roles: invite.roles,
        scope: invite.scope,
        expiresAt: invite.expiresAt.toISOString(),
        status: 'pending' as const,
      })),
    };
  }

  private created(doc: TeamInviteDocument, roles: PlatformRole[], token: string): TeamInviteCreated {
    return {
      id: doc._id.toHexString(),
      expiresAt: doc.expiresAt.toISOString(),
      roles,
      acceptPath: `/join-team?token=${encodeURIComponent(token)}`,
    };
  }

  private async findByToken(token: string): Promise<TeamInviteDocument> {
    const doc = await this.invites.findOne({ tokenHash: hashToken(token) }).exec();
    if (!doc) throw AppException.notFound('Invite not found');
    if (!tokensMatch(doc.tokenHash, token)) throw AppException.notFound('Invite not found');
    return doc;
  }

  private async byId(id: string): Promise<TeamInviteDocument> {
    if (!Types.ObjectId.isValid(id)) throw AppException.notFound('Invite not found');
    const doc = await this.invites.findById(id).exec();
    if (!doc) throw AppException.notFound('Invite not found');
    return doc;
  }

  /** Throws when the invite cannot be accepted. Does not write. */
  private open(doc: TeamInviteDocument | null): asserts doc is TeamInviteDocument {
    if (!doc) throw AppException.notFound('Invite not found');
    if (doc.usedAt) throw conflict('This invite has already been used', 'INVITE_USED');
    if (doc.cancelledAt) throw conflict('This invite was cancelled', 'INVITE_CANCELLED');
    if (doc.expiresAt.getTime() <= Date.now()) {
      throw conflict('This invite has expired', 'INVITE_EXPIRED');
    }
  }

  private member(account: AccountDocument): TeamMember {
    const roles = this.rolesOf(account);
    const scope = roles.includes('super_admin')
      ? { ...ALL_SCOPE }
      : (account.platformScope ?? { mode: 'scoped' as const, zoneIds: [], shopUnitIds: [] });
    return {
      id: account._id.toHexString(),
      name: account.name,
      roles,
      scope,
      status: account.status === 'suspended' ? 'suspended' : 'active',
      lastLoginAt: account.lastLoginAt ? account.lastLoginAt.toISOString() : null,
      flaggedNoScope: flagged(roles, scope),
    };
  }

  private coversZone(account: AccountDocument, roles: readonly PlatformRole[], zoneId: string): boolean {
    if (roles.includes('super_admin')) return true;
    if (account.platformScope?.mode === 'all') return true;
    return (account.platformScope?.zoneIds ?? []).some((id) => String(id) === zoneId);
  }

  private rolesOf(account: AccountDocument): PlatformRole[] {
    return normalizePlatformRoles([
      ...(account.platformRole ? [account.platformRole] : []),
      ...(account.platformRoles ?? []),
    ]);
  }

  private async otherSuperAdmins(id: string): Promise<AccountDocument[]> {
    const active = await this.accounts.find({ status: 'active' }).exec();
    return active.filter(
      (item) => item._id.toHexString() !== id && this.rolesOf(item).includes('super_admin'),
    );
  }

  private async moveTo(
    actorId: string,
    account: AccountDocument,
    open: PharmacyOrderDocument[],
    reassignTo: string,
  ): Promise<void> {
    if (reassignTo === account._id.toHexString()) {
      throw conflict('Choose a different delivery person', 'SAME_PERSON');
    }
    const target = Types.ObjectId.isValid(reassignTo)
      ? await this.accounts.findById(reassignTo).exec()
      : null;
    const targetRoles = target ? this.rolesOf(target) : [];
    if (!target || target.status !== 'active' || !targetRoles.includes('delivery')) {
      throw conflict('Choose an active delivery person', 'NOT_A_DELIVERY_PERSON');
    }
    const nextStaff = new Types.ObjectId(reassignTo);
    for (const order of open) {
      const updated = await this.orders
        .findOneAndUpdate(
          { _id: order._id, status: 'out_for_delivery', deliveryStaffId: account._id },
          { $set: { deliveryStaffId: nextStaff } },
          { new: true },
        )
        .exec();
      if (!updated) throw conflict('This order changed. Refresh and try again.', 'ORDER_CHANGED');
      await this.audit.record({
        actorUserId: actorId,
        action: 'pharmacy.order.reassign',
        entity: 'pharmacyOrder',
        entityId: order._id,
        before: { status: 'out_for_delivery', deliveryStaffId: account._id.toHexString() },
        after: { status: 'out_for_delivery', deliveryStaffId: reassignTo },
      });
    }
  }

  private async returnToQueue(
    actorId: string,
    account: AccountDocument,
    open: PharmacyOrderDocument[],
  ): Promise<void> {
    for (const order of open) {
      const updated = await this.orders
        .findOneAndUpdate(
          { _id: order._id, status: 'out_for_delivery', deliveryStaffId: account._id },
          {
            $set: { status: 'dispatched', deliveryStaffId: null },
            $push: {
              statusHistory: {
                status: 'dispatched',
                at: new Date(),
                actor: 'doqto_delivery',
                note: 'Returned to the queue',
              },
            },
          },
          { new: true },
        )
        .exec();
      if (!updated) throw conflict('This order changed. Refresh and try again.', 'ORDER_CHANGED');
      await this.audit.record({
        actorUserId: actorId,
        action: 'pharmacy.order.return_to_queue',
        entity: 'pharmacyOrder',
        entityId: order._id,
        before: { status: 'out_for_delivery', deliveryStaffId: account._id.toHexString() },
        after: { status: 'dispatched', deliveryStaffId: null },
      });
    }
  }
}
