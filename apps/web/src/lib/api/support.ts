import { ENDPOINTS, SupportContactSchema, type SupportContact } from '@doqto/shared';
import { apiRequest } from './client';

/** The Doqto team's patient support phone and email (AD-06). Public. */
export function getSupportContact(signal?: AbortSignal): Promise<SupportContact> {
  return apiRequest(ENDPOINTS.supportContact, {
    schema: SupportContactSchema,
    noRefresh: true,
    signal,
  });
}
