import { z } from 'zod';
import { isApiError, isNetworkError } from '@doqto/api-client';
import {
  AdminReviewItemSchema,
  AdminReviewListSchema,
  ApplicationDetailSchema,
  ApplicationListSchema,
  ProfileChangeDetailSchema,
  ProfileChangeListSchema,
  AssignPharmacyOrdersRequestSchema,
  PharmacyAssignmentBatchSchema,
  PharmacyRiderListSchema,
  PharmacyZoneQueueSchema,
  UnassignedShopListSchema,
  ZoneListSchema,
  ZoneSchema,
  TeamInviteCreatedSchema,
  TeamInvitePreviewSchema,
  TeamListSchema,
  TeamMemberSchema,
  TotpSetupSchema,
  ViewLogListSchema,
  LabAuditListSchema,
  LabReportAccessListSchema,
  type TeamDisable,
  type TeamInviteAccept,
  type TeamInviteRequest,
  type TeamMemberUpdate,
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

export const teamKey = ['admin', 'team'] as const;

export const listTeam = (query?: { role?: string; zoneId?: string; permission?: string }) =>
  apiRequest(paths.team, { query, schema: TeamListSchema });

export const inviteTeamMember = (input: TeamInviteRequest) =>
  apiRequest(paths.teamInvites, { method: 'POST', body: input, schema: TeamInviteCreatedSchema });

export const resendTeamInvite = (id: string) =>
  apiRequest(paths.teamInvite(id), { method: 'POST', schema: TeamInviteCreatedSchema });

export const cancelTeamInvite = (id: string) =>
  apiRequest(paths.teamInvite(id), {
    method: 'DELETE',
    schema: z.object({ cancelled: z.literal(true) }),
  });

export const updateTeamMember = (id: string, input: TeamMemberUpdate) =>
  apiRequest(paths.teamMember(id), { method: 'PUT', body: input, schema: TeamMemberSchema });

export const disableTeamMember = (id: string, input: TeamDisable) =>
  apiRequest(paths.teamMemberDisable(id), { method: 'POST', body: input, schema: TeamMemberSchema });

export const resetTeamTotp = (id: string) =>
  apiRequest(paths.teamMemberTotpReset(id), {
    method: 'POST',
    schema: z.object({ reset: z.literal(true) }),
  });

export const viewLogKey = ['admin', 'view-log'] as const;

export const listViewLog = (query: { accountId?: string; day?: string }) =>
  apiRequest(paths.viewLog, { query, schema: ViewLogListSchema });

export const reportViewsKey = ['admin', 'report-views'] as const;

export const listReportViews = (query: { day?: string }) =>
  apiRequest(paths.reportViews, { query, schema: LabReportAccessListSchema });

export const labAuditKey = ['admin', 'lab-audit'] as const;

export const listLabAudit = (query: { unitId: string; day?: string }) =>
  apiRequest(paths.labAudit, { query, schema: LabAuditListSchema });

export const setupTotp = () => apiRequest(paths.totpSetup, { method: 'POST', schema: TotpSetupSchema });

export const confirmTotp = (code: string) =>
  apiRequest(paths.totpConfirm, {
    method: 'POST',
    body: { code },
    schema: z.object({ totpEnabled: z.literal(true) }),
  });

export const previewTeamInvite = (token: string) =>
  apiRequest(paths.teamInvitePreview, { query: { token }, schema: TeamInvitePreviewSchema });

export const acceptTeamInvite = (input: TeamInviteAccept) =>
  apiRequest(paths.teamInviteAccept, {
    method: 'POST',
    body: input,
    schema: z.object({ id: z.string() }),
  });

export const zonesKey = ['admin', 'zones'] as const;

export const listZones = (): Promise<ZoneList> =>
  apiRequest(paths.zones, { schema: ZoneListSchema });

export const unassignedShopsKey = ['admin', 'zones', 'unassigned'] as const;

export const listUnassignedShops = () =>
  apiRequest(paths.zonesUnassigned, { schema: UnassignedShopListSchema });

export const zoneQueueKey = ['admin', 'dispatch'] as const;

export const listZoneQueue = () =>
  apiRequest(paths.pharmacyOrderQueue, { schema: PharmacyZoneQueueSchema });

export const listRiders = (orderNumber: string) =>
  apiRequest(`${paths.pharmacyOrderRiders}?orderNumber=${encodeURIComponent(orderNumber)}`, {
    schema: PharmacyRiderListSchema,
  });

export const assignOrders = (orderNumbers: string[], accountId: string, reason?: string) =>
  apiRequest(paths.pharmacyOrderAssignments, {
    method: 'POST',
    body: AssignPharmacyOrdersRequestSchema.parse({
      orderNumbers,
      accountId,
      ...(reason ? { reason } : {}),
    }),
    schema: PharmacyAssignmentBatchSchema,
  });

export const releaseOrder = (orderNumber: string, reason: string) =>
  apiRequest(paths.pharmacyOrderRelease, {
    method: 'POST',
    body: { orderNumber, reason },
    schema: PharmacyAssignmentBatchSchema,
  });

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
