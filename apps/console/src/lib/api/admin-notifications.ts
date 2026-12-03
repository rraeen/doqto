import {
  ENDPOINTS,
  NotificationProblemPageSchema,
  NotificationProblemSchema,
  NotificationSummarySchema,
  RetryNotificationRequestSchema,
  type NotificationChannel,
  type NotificationProblem,
  type NotificationProblemPage,
  type NotificationProblemView,
  type NotificationSummary,
  type RetryNotificationRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface NotificationsQuery {
  view: NotificationProblemView;
  channel?: NotificationChannel;
  cursor?: string | null;
}

/** What the notifications monitor needs from the server (AD-05). Tests pass their own. */
export interface NotificationsAdminClient {
  summary(): Promise<NotificationSummary>;
  list(query: NotificationsQuery): Promise<NotificationProblemPage>;
  retry(id: string, body: RetryNotificationRequest): Promise<NotificationProblem>;
}

export const adminNotificationsKey = ['admin', 'notifications'] as const;

const paths = ENDPOINTS.platform;

export const notificationsAdminClient: NotificationsAdminClient = {
  summary: () => apiRequest(paths.notificationsSummary, { schema: NotificationSummarySchema }),
  list: ({ view, channel, cursor }) =>
    apiRequest(paths.notifications, {
      query: { view, ...(channel ? { channel } : {}), ...(cursor ? { cursor } : {}), limit: '20' },
      schema: NotificationProblemPageSchema,
    }),
  retry: (id, body) =>
    apiRequest(paths.notificationRetry(id), {
      method: 'POST',
      body: RetryNotificationRequestSchema.parse(body),
      schema: NotificationProblemSchema,
    }),
};
