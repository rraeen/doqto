import {
  NOTIFICATION_STUCK_AFTER_MINUTES,
  NotificationProblemQuerySchema,
  RetryNotificationRequestSchema,
  type NotificationErrorKind,
  type NotificationProblem,
  type NotificationProblemPage,
  type NotificationRetryBlock,
  type NotificationSummary,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type FilterQuery, isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { scrubError } from '../jobs/jobs.service';
import { User } from '../users/user.schema';
import { maskPhone } from './message-format';
import { Notification, NotificationDocument } from './notification.schema';
import { decodeCursor, encodeCursor } from './notifications.service';

const stuckFilter = (now: Date): FilterQuery<Notification> => {
  const before = new Date(now.getTime() - NOTIFICATION_STUCK_AFTER_MINUTES * 60_000);
  return {
    $or: [
      { status: 'queued', sendAfter: { $lt: before } },
      { status: 'sending', lockedUntil: { $lt: before } },
    ],
  };
};

/** The stored error text can quote what we sent, so only its kind leaves the server. */
function errorKind(lastError: string | undefined): NotificationErrorKind | null {
  if (!lastError) return null;
  if (lastError.startsWith('ProviderInputError')) return 'rejected_input';
  if (lastError.startsWith('ProviderNotConfiguredError')) return 'not_configured';
  if (lastError === 'No device accepted the push') return 'no_device';
  if (lastError === 'Account is not active') return 'account_inactive';
  if (lastError.startsWith('Daily cap')) return 'daily_cap';
  if (/^(AbortError|TimeoutError)|ETIMEDOUT|ECONN|ENOTFOUND|fetch failed/.test(lastError))
    return 'network';
  return 'provider_error';
}

function retryBlock(n: Notification, active: boolean): NotificationRetryBlock | null {
  // Secret parameters are stored empty; once the sealed copy is dropped the message cannot be
  // rebuilt. Push copies show them masked anyway.
  if (n.channel !== 'webpush' && !n.sealed && n.params.includes('')) return 'secret_removed';
  return active ? null : 'account_inactive';
}

function view(n: NotificationDocument, active: boolean): NotificationProblem {
  const failed = n.status === 'failed';
  const block = failed ? retryBlock(n, active) : null;
  return {
    id: n._id.toHexString(),
    phoneMasked: maskPhone(n.phone),
    channel: n.channel,
    template: n.template,
    status: n.status,
    attempts: n.attempts,
    errorKind: errorKind(n.lastError),
    createdAt: n.createdAt.toISOString(),
    sendAfter: n.sendAfter.toISOString(),
    retriedAt: n.retriedAt?.toISOString() ?? null,
    canRetry: failed && !block,
    retryBlock: block,
  };
}

/**
 * AD-05: the team's view of the outbox. `settings.manage` is held only by super admins, who are
 * never limited to zones, so nothing here is zone filtered.
 */
@Injectable()
export class NotificationMonitorService {
  constructor(
    @InjectModel(Notification.name) private readonly notifications: Model<Notification>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly audit: AuditService,
  ) {}

  async summary(now = new Date()): Promise<NotificationSummary> {
    const [groups, stuck] = await Promise.all([
      this.notifications
        .aggregate<{ _id: Pick<Notification, 'status' | 'channel'>; count: number }>([
          { $group: { _id: { status: '$status', channel: '$channel' }, count: { $sum: 1 } } },
        ])
        .exec(),
      this.notifications.countDocuments(stuckFilter(now)).exec(),
    ]);
    return {
      counts: groups.map((g) => ({
        status: g._id.status,
        channel: g._id.channel,
        count: g.count,
      })),
      stuck,
    };
  }

  /** Failed or stuck messages, newest first. */
  async list(raw: unknown, now = new Date()): Promise<NotificationProblemPage> {
    const q = zodCheck(NotificationProblemQuerySchema, raw);
    const before = decodeCursor(q.cursor);
    const rows: NotificationDocument[] = await this.notifications
      .find({
        ...(q.view === 'stuck' ? stuckFilter(now) : { status: 'failed' }),
        ...(q.channel ? { channel: q.channel } : {}),
        ...(before ? { _id: { $lt: before } } : {}),
      })
      .sort({ _id: -1 })
      .limit(q.limit + 1)
      .exec();
    const page = rows.slice(0, q.limit);
    const active = await this.activeUsers(page.map((n) => n.userId));
    return {
      items: page.map((n) => view(n, active.has(n.userId.toHexString()))),
      nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]!._id) : null,
    };
  }

  /**
   * Puts the same failed row back in the queue (same dedupe key, so no second message row) for
   * exactly one more attempt. Of two presses at once only one wins.
   */
  async retry(
    admin: PlatformUser,
    id: string,
    body: unknown,
    now = new Date(),
  ): Promise<NotificationProblem> {
    const { reason } = zodCheck(RetryNotificationRequestSchema, body);
    const row = isValidObjectId(id) ? await this.notifications.findById(id).exec() : null;
    if (!row) throw AppException.notFound('Message not found');
    if (row.status !== 'failed') throw conflict('Only a failed message can be retried');
    const block = retryBlock(row, (await this.activeUsers([row.userId])).size > 0);
    if (block === 'secret_removed')
      throw conflict('This message held a code that is no longer kept, so it cannot be sent again');
    if (block === 'account_inactive') throw conflict('This account is not active');
    const queued = await this.notifications
      .findOneAndUpdate(
        { _id: row._id, status: 'failed', attempts: row.attempts },
        {
          $set: { status: 'queued', sendAfter: now, retriedAt: now },
          $unset: { lastError: 1, lockedUntil: 1 },
        },
        { new: true },
      )
      .exec();
    if (!queued) throw conflict('This message is already being retried');
    await this.audit.record({
      actorUserId: admin.id,
      action: 'platform.notification_retry',
      entity: 'notifications',
      entityId: row._id,
      before: { status: 'failed', attempts: row.attempts },
      // The reason is free text: strip anything that looks like a phone or code.
      after: { status: 'queued', reason: scrubError(reason) },
    });
    return view(queued, true);
  }

  private async activeUsers(ids: Types.ObjectId[]): Promise<Set<string>> {
    const found = await this.users.find({ _id: { $in: ids }, status: 'active' }, { _id: 1 }).exec();
    return new Set(found.map((u) => u._id.toHexString()));
  }
}

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);
