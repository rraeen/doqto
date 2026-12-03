/**
 * Admin notifications monitor (AD-05). What the Doqto team sees of the outbox: counts, and the
 * failed and stuck messages. The phone is always masked; parameters, sealed content and the
 * provider's error text are never part of these shapes (only an error kind).
 */
import { z } from 'zod';
import { CursorQuerySchema, IsoDateTimeSchema, ObjectIdSchema, pageSchema } from './common';
import { NotificationChannelSchema, NotificationStatusSchema } from './notifications';

/** A queued message this long past due, or a send this long past its lease, counts as stuck. */
export const NOTIFICATION_STUCK_AFTER_MINUTES = 10;
export const NOTIFICATION_RETRY_REASON_MIN = 5;
export const NOTIFICATION_RETRY_REASON_MAX = 300;

export const NOTIFICATION_ERROR_KINDS = [
  'rejected_input',
  'not_configured',
  'network',
  'provider_error',
  'no_device',
  'account_inactive',
  'daily_cap',
] as const;
export type NotificationErrorKind = (typeof NOTIFICATION_ERROR_KINDS)[number];

/** Why a failed message cannot be retried. `secret_removed`: its visit code is no longer kept. */
export const NOTIFICATION_RETRY_BLOCKS = ['secret_removed', 'account_inactive'] as const;
export type NotificationRetryBlock = (typeof NOTIFICATION_RETRY_BLOCKS)[number];

export const NOTIFICATION_PROBLEM_VIEWS = ['failed', 'stuck'] as const;
export type NotificationProblemView = (typeof NOTIFICATION_PROBLEM_VIEWS)[number];

export const NotificationSummarySchema = z.object({
  /** Only the status and channel pairs that have messages (the outbox keeps 90 days). */
  counts: z.array(
    z.object({
      status: NotificationStatusSchema,
      channel: NotificationChannelSchema,
      count: z.number().int().nonnegative(),
    }),
  ),
  stuck: z.number().int().nonnegative(),
});
export type NotificationSummary = z.infer<typeof NotificationSummarySchema>;

export const NotificationProblemQuerySchema = CursorQuerySchema.extend({
  view: z.enum(NOTIFICATION_PROBLEM_VIEWS).default('failed'),
  channel: NotificationChannelSchema.optional(),
}).strict();
export type NotificationProblemQuery = z.input<typeof NotificationProblemQuerySchema>;

export const NotificationProblemSchema = z
  .object({
    id: ObjectIdSchema,
    phoneMasked: z.string(),
    channel: NotificationChannelSchema,
    template: z.string(),
    status: NotificationStatusSchema,
    attempts: z.number().int().nonnegative(),
    errorKind: z.enum(NOTIFICATION_ERROR_KINDS).nullable(),
    createdAt: IsoDateTimeSchema,
    sendAfter: IsoDateTimeSchema,
    /** When someone last pressed retry. */
    retriedAt: IsoDateTimeSchema.nullable(),
    canRetry: z.boolean(),
    retryBlock: z.enum(NOTIFICATION_RETRY_BLOCKS).nullable(),
  })
  .strict();
export type NotificationProblem = z.infer<typeof NotificationProblemSchema>;

export const NotificationProblemPageSchema = pageSchema(NotificationProblemSchema);
export type NotificationProblemPage = z.infer<typeof NotificationProblemPageSchema>;

export const RetryNotificationRequestSchema = z
  .object({
    reason: z.string().trim().min(NOTIFICATION_RETRY_REASON_MIN).max(NOTIFICATION_RETRY_REASON_MAX),
  })
  .strict();
export type RetryNotificationRequest = z.infer<typeof RetryNotificationRequestSchema>;
