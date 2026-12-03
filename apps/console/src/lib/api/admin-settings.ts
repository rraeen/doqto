import {
  ENDPOINTS,
  PlatformSettingsSchema,
  UpdatePlatformSettingsRequestSchema,
  type PlatformSettings,
  type UpdatePlatformSettingsRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';

/** What the settings screen needs from the server (AD-06). Tests pass their own. */
export interface SettingsAdminClient {
  get(): Promise<PlatformSettings>;
  save(body: UpdatePlatformSettingsRequest): Promise<PlatformSettings>;
}

export const adminSettingsKey = ['admin', 'platform-settings'] as const;

export const settingsAdminClient: SettingsAdminClient = {
  get: () => apiRequest(ENDPOINTS.platform.settings, { schema: PlatformSettingsSchema }),
  save: (body) =>
    apiRequest(ENDPOINTS.platform.settings, {
      method: 'PUT',
      body: UpdatePlatformSettingsRequestSchema.parse(body),
      schema: PlatformSettingsSchema,
    }),
};
