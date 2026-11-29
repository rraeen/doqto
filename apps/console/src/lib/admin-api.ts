import { z } from 'zod';
import { isApiError, isNetworkError } from '@doqto/api-client';
import {
  AdminReviewItemSchema,
  AdminReviewListSchema,
  ApplicationDetailSchema,
  ApplicationListSchema,
  ProfileChangeDetailSchema,
  ProfileChangeListSchema,
  ZoneListSchema,
  ZoneSchema,
  ENDPOINTS,
  type CreateZoneRequest,
  type UpdateZoneRequest,
  type Zone,
  type ZoneList,
  type AdminReviewFilter,
  type AdminReviewItem,
  type AdminReviewList,
  type RejectReviewRequest,
  type ApplicationDecisionRequest,
  type ApplicationDetail,
  type ApplicationList,
  type ProfileChangeDetail,
  type ProfileChangeList,
  type UnitStatus,
} from '@doqto/shared';
import { apiRequest } from './api';

const paths = ENDPOINTS.platform;

export const applicationsKey = (status: UnitStatus | 'all') =>
  ['admin', 'applications', status] as const;

export const listApplications = (status: UnitStatus | 'all'): Promise<ApplicationList> =>
  apiRequest(paths.applications, {
    query: status === 'all' ? undefined : { status },
    schema: ApplicationListSchema,
  });

export const getApplication = (id: string): Promise<ApplicationDetail> =>
  apiRequest(paths.application(id), { schema: ApplicationDetailSchema });

export const decideApplication = (
  id: string,
  input: ApplicationDecisionRequest,
): Promise<ApplicationDetail> =>
  apiRequest(paths.decision(id), { method: 'POST', body: input, schema: ApplicationDetailSchema });

/** Permanently deletes a Hospital / Clinic application (refused while it is still in use). */
export const deleteApplication = (id: string): Promise<unknown> =>
  apiRequest(paths.application(id), {
    method: 'DELETE',
    schema: z.object({ deleted: z.literal(true) }),
  });

export const profileChangesKey = ['admin', 'profile-changes'] as const;

/** Changes doctors made to their profile, waiting for approval. */
export const listProfileChanges = (): Promise<ProfileChangeList> =>
  apiRequest(paths.profileChanges, { schema: ProfileChangeListSchema });

export const getProfileChange = (id: string): Promise<ProfileChangeDetail> =>
  apiRequest(paths.profileChange(id), { schema: ProfileChangeDetailSchema });

export const decideProfileChange = (
  id: string,
  input: { decision: 'approve' | 'reject'; note?: string },
): Promise<ProfileChangeList> =>
  apiRequest(paths.profileChangeDecision(id), {
    method: 'POST',
    body: input,
    schema: ProfileChangeListSchema,
  });

export const zonesKey = ['admin', 'zones'] as const;

export const listZones = (): Promise<ZoneList> =>
  apiRequest(paths.zones, { schema: ZoneListSchema });

export const createZone = (input: CreateZoneRequest): Promise<Zone> =>
  apiRequest(paths.zones, { method: 'POST', body: input, schema: ZoneSchema });

export const updateZone = (id: string, input: UpdateZoneRequest): Promise<Zone> =>
  apiRequest(paths.zone(id), { method: 'PUT', body: input, schema: ZoneSchema });

/** Refused with CONFLICT while pharmacy shops still use the zone's PIN codes. */
export const deleteZone = (id: string): Promise<unknown> =>
  apiRequest(paths.zone(id), {
    method: 'DELETE',
    schema: z.object({ deleted: z.literal(true) }),
  });

/** The translation key (admin texts) for an error from the admin routes. */
export function authErrorKey(
  err: unknown,
): 'authError.forbidden' | 'authError.conflict' | 'authError.network' | 'authError.generic' {
  if (isNetworkError(err)) return 'authError.network';
  if (!isApiError(err)) return 'authError.generic';
  if (err.code === 'FORBIDDEN') return 'authError.forbidden';
  if (err.code === 'CONFLICT') return 'authError.conflict';
  return 'authError.generic';
}

export const reviewsKey = (state: AdminReviewFilter) => ['admin', 'reviews', state] as const;

/** Reviews waiting for approval (default) or published ones that were reported. */
export const listReviews = (state: AdminReviewFilter): Promise<AdminReviewList> =>
  apiRequest(paths.reviews, { query: { state }, schema: AdminReviewListSchema });

export const approveReview = (id: string): Promise<AdminReviewItem> =>
  apiRequest(paths.reviewApprove(id), { method: 'POST', schema: AdminReviewItemSchema });

export const rejectReview = (id: string, input: RejectReviewRequest): Promise<AdminReviewItem> =>
  apiRequest(paths.reviewReject(id), {
    method: 'POST',
    body: input,
    schema: AdminReviewItemSchema,
  });
