import { isApiError, isNetworkError } from '@doqto/api-client';
import {
  DoctorReviewsConsoleSchema,
  PublicReviewSchema,
  type DoctorReviewsConsole,
  type PublicReview,
  ChatMessageSchema,
  MyProfileSchema,
  ChatMessagesResponseSchema,
  ChatThreadsResponseSchema,
  CodeSentResponseSchema,
  ConsoleAccountSchema,
  ConsoleSessionSchema,
  StaffListSchema,
  StaffMemberSchema,
  USERNAME_REGEX,
  ConfirmAppointmentResponseSchema,
  DaySheetItemSchema,
  DaySheetResponseSchema,
  DoctorStatusSchema,
  QueueActionResponseSchema,
  SendVisitOtpResponseSchema,
  ENDPOINTS,
  AffiliationCandidateListSchema,
  AffiliationListSchema,
  AffiliationSchema,
  DoctorPlacesSchema,
  ScheduleSchema,
  WorkspaceDetailSchema,
  WorkspaceSchema,
  type Affiliation,
  type AffiliationCandidateList,
  type AffiliationList,
  type CreateAffiliationRequest,
  type DoctorPlaces,
  type FrontDeskLevel,
  type ChatMessage,
  type MyProfile,
  type ChatMessagesResponse,
  type ChatThreadsResponse,
  type CodeSentResponse,
  type ConsoleAccount,
  type CheckInRequest,
  type ConfirmAppointmentResponse,
  type CreateClinicAppointmentRequest,
  type ConsoleSession,
  type CreateStaffRequest,
  type StaffList,
  type StaffMember,
  type UpdateStaffRequest,
  type DaySheetItem,
  type DaySheetResponse,
  type DoctorStatus,
  type QueueActionResponse,
  type SendVisitOtpResponse,
  type PutScheduleRequest,
  type Schedule,
  type Workspace,
  type WorkspaceDetail,
  type WorkspaceType,
  platformPermissionsFor,
} from '@doqto/shared';
import { z } from 'zod';
import { apiRequest } from './api';
import { adminPath, changePasswordPath, homeFor, servicesPath } from './app-config';

const NoContent = z.void();
const paths = ENDPOINTS.consoleAuth;

/**
 * What a person typed into "phone or email" as the API expects it: an email lower-cased, an Indian
 * mobile number (10 digits, with or without +91 / 0) as +91XXXXXXXXXX. Anything else is returned
 * trimmed and the form shows the validation message.
 */
export function normalizeIdentifier(raw: string): string {
  const v = raw.trim();
  if (v.includes('@')) return v.toLowerCase();
  const digits = v.replace(/[\s()-]/g, '');
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  if (m) return `+91${m[1]}`;
  // A staff username is typed in any case and compared lower-cased.
  return USERNAME_REGEX.test(v.toLowerCase()) ? v.toLowerCase() : v;
}

export const isValidIdentifier = (v: string) =>
  /^\+91[6-9]\d{9}$/.test(v) || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** Sign-in also takes a staff username, which the registration form does not. */
export const isValidLoginIdentifier = (v: string) => isValidIdentifier(v) || USERNAME_REGEX.test(v);

/** Same rule as the API: 10+ characters with a letter and a number. */
export const isStrongPassword = (v: string) =>
  v.length >= 10 && v.length <= 128 && /[A-Za-z]/.test(v) && /\d/.test(v);

export const registerAccount = (input: {
  name: string;
  identifier: string;
  password: string;
  language: 'en' | 'hi';
}): Promise<CodeSentResponse> =>
  apiRequest(paths.register, {
    method: 'POST',
    body: input,
    schema: CodeSentResponseSchema,
    noRefresh: true,
  });

export const verifyAccount = (identifier: string, code: string): Promise<ConsoleSession> =>
  apiRequest(paths.verify, {
    method: 'POST',
    body: { identifier, code },
    schema: ConsoleSessionSchema,
    noRefresh: true,
  });

export const resendCode = (identifier: string): Promise<CodeSentResponse> =>
  apiRequest(paths.resend, {
    method: 'POST',
    body: { identifier },
    schema: CodeSentResponseSchema,
    noRefresh: true,
  });

export const login = (
  identifier: string,
  password: string,
  totp?: string,
): Promise<ConsoleSession> =>
  apiRequest(paths.login, {
    method: 'POST',
    body: { identifier, password, ...(totp ? { totp } : {}) },
    schema: ConsoleSessionSchema,
    noRefresh: true,
  });

export const forgotPassword = (identifier: string): Promise<CodeSentResponse> =>
  apiRequest(paths.forgotPassword, {
    method: 'POST',
    body: { identifier },
    schema: CodeSentResponseSchema,
    noRefresh: true,
  });

export const resetPassword = (input: {
  identifier: string;
  code: string;
  newPassword: string;
}): Promise<void> =>
  apiRequest(paths.resetPassword, {
    method: 'POST',
    body: input,
    schema: NoContent,
    noRefresh: true,
  });

export const logout = (): Promise<void> =>
  apiRequest(paths.logout, { method: 'POST', body: {}, schema: NoContent, noRefresh: true });

export const getMe = (): Promise<ConsoleAccount> =>
  apiRequest(paths.me, { schema: ConsoleAccountSchema });

/** A signed-in account chooses a new password (a staff member's first step). */
export const changePassword = (input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> =>
  apiRequest(paths.changePassword, { method: 'POST', body: input, schema: NoContent });

export const staffKey = (unitId: string) => ['console', 'staff', unitId] as const;

/** The owner's staff logins for one service. */
export const getStaff = (unitId: string): Promise<StaffList> =>
  apiRequest(ENDPOINTS.consoleStaff(unitId), { schema: StaffListSchema });

export const createStaff = (unitId: string, body: CreateStaffRequest): Promise<StaffMember> =>
  apiRequest(ENDPOINTS.consoleStaff(unitId), { method: 'POST', body, schema: StaffMemberSchema });

export const updateStaff = (
  unitId: string,
  accountId: string,
  body: UpdateStaffRequest,
): Promise<StaffMember> =>
  apiRequest(ENDPOINTS.consoleStaffMember(unitId, accountId), {
    method: 'PATCH',
    body,
    schema: StaffMemberSchema,
  });

export const resetStaffPassword = (
  unitId: string,
  accountId: string,
  password: string,
): Promise<void> =>
  apiRequest(ENDPOINTS.consoleStaffPassword(unitId, accountId), {
    method: 'POST',
    body: { password },
    schema: NoContent,
  });

export const removeStaff = (unitId: string, accountId: string): Promise<void> =>
  apiRequest(ENDPOINTS.consoleStaffMember(unitId, accountId), {
    method: 'DELETE',
    schema: NoContent,
  });

export const meKey = ['console', 'me'] as const;
export const scheduleKey = (unitId: string, placeId?: string) =>
  ['console', 'schedule', unitId, placeId ?? 'own'] as const;
export const placesKey = (unitId: string) => ['console', 'places', unitId] as const;
export const affiliationsKey = (unitId: string) => ['console', 'affiliations', unitId] as const;
export const waitingKey = (unitId: string) =>
  ['console', 'appointments', 'waiting', unitId] as const;
export const upcomingKey = (unitId: string) =>
  ['console', 'appointments', 'upcoming', unitId] as const;
export const dayKey = (unitId: string, date: string, placeId?: string) =>
  ['console', 'appointments', 'day', unitId, date, placeId ?? 'own'] as const;

export const profileKey = (unitId: string) => ['console', 'profile', unitId] as const;

/** What patients see of the doctor now, and the change waiting for approval. */
export const getMyProfile = (unitId: string): Promise<MyProfile> =>
  apiRequest(ENDPOINTS.consoleProfile(unitId), { schema: MyProfileSchema });

/** Keeps the edited profile as a pending change for Doqto to approve. */
export const saveMyProfile = (
  unitId: string,
  profile: Record<string, unknown>,
): Promise<MyProfile> =>
  apiRequest(ENDPOINTS.consoleProfile(unitId), {
    method: 'PUT',
    body: { profile },
    schema: MyProfileSchema,
  });

export const uploadProfilePhoto = (unitId: string, photo: Blob): Promise<MyProfile> => {
  const formData = new FormData();
  formData.append('file', photo, 'photo.jpg');
  return apiRequest(ENDPOINTS.consoleProfilePhoto(unitId), {
    method: 'PUT',
    formData,
    schema: MyProfileSchema,
  });
};

export const withdrawProfileChange = (unitId: string): Promise<MyProfile> =>
  apiRequest(ENDPOINTS.consoleProfile(unitId), { method: 'DELETE', schema: MyProfileSchema });

export const chatsKey = (unitId: string) => ['console', 'chats', unitId] as const;
export const chatKey = (unitId: string, appointmentId: string) =>
  ['console', 'chats', unitId, appointmentId] as const;

/** The doctor's conversations with patients, the latest message first. */
export const getChats = (unitId: string): Promise<ChatThreadsResponse> =>
  apiRequest(ENDPOINTS.consoleChats(unitId), { schema: ChatThreadsResponseSchema });

/** One conversation; reading it marks the patient's messages as read. */
export const getChat = (unitId: string, appointmentId: string): Promise<ChatMessagesResponse> =>
  apiRequest(ENDPOINTS.consoleChat(unitId, appointmentId), { schema: ChatMessagesResponseSchema });

export const sendChatMessage = (
  unitId: string,
  appointmentId: string,
  text: string,
): Promise<ChatMessage> =>
  apiRequest(ENDPOINTS.consoleChat(unitId, appointmentId), {
    method: 'POST',
    body: { text },
    schema: ChatMessageSchema,
  });

/** Paid bookings, on any date, that wait for the doctor to accept them. */
export const getWaiting = (unitId: string): Promise<DaySheetItem[]> =>
  apiRequest(ENDPOINTS.consoleAppointmentsWaiting(unitId), { schema: z.array(DaySheetItemSchema) });

/** Accepted bookings from today on, on any date. */
export const getUpcoming = (unitId: string): Promise<DaySheetItem[]> =>
  apiRequest(ENDPOINTS.consoleAppointmentsUpcoming(unitId), {
    schema: z.array(DaySheetItemSchema),
  });

/** One day of bookings (IST `YYYY-MM-DD`). */
export const getDay = (unitId: string, date: string, placeId?: string): Promise<DaySheetResponse> =>
  apiRequest(ENDPOINTS.consoleAppointments(unitId), {
    query: { date, placeId },
    schema: DaySheetResponseSchema,
  });

// ---- the visit day (queue) ----

const post = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  apiRequest(path, { method: 'POST', body, schema });

/** The patient is at the clinic: check them in with their visit code or a code sent to their phone. */
export const checkInPatient = (
  unitId: string,
  body: Pick<CheckInRequest, 'appointmentId' | 'method' | 'code'>,
): Promise<QueueActionResponse> =>
  post(ENDPOINTS.consoleQueueCheckIn(unitId), body, QueueActionResponseSchema);

/** Finishes the patient with the doctor (if any) and calls the next one. */
export const callNext = (
  unitId: string,
  currentAppointmentId: string | null,
  placeId?: string,
): Promise<QueueActionResponse> =>
  post(
    ENDPOINTS.consoleQueueNext(unitId),
    { currentAppointmentId, placeId },
    QueueActionResponseSchema,
  );

export const sendCheckInCode = (
  unitId: string,
  appointmentId: string,
): Promise<SendVisitOtpResponse> =>
  post(ENDPOINTS.consoleQueueSendOtp(unitId, appointmentId), {}, SendVisitOtpResponseSchema);

export const markNoShow = (unitId: string, appointmentId: string): Promise<QueueActionResponse> =>
  post(ENDPOINTS.consoleQueueNoShow(unitId, appointmentId), {}, QueueActionResponseSchema);

/** Puts a waiting patient right before another one. */
export const moveInQueue = (
  unitId: string,
  appointmentId: string,
  beforeAppointmentId: string,
): Promise<QueueActionResponse> =>
  post(
    ENDPOINTS.consoleQueueMove(unitId, appointmentId),
    { beforeAppointmentId },
    QueueActionResponseSchema,
  );

/** The doctor's live status that patients see. */
export const setLiveStatus = (
  unitId: string,
  body: { state: DoctorStatus['state']; delayMinutes?: number; message?: string | null },
  placeId?: string,
): Promise<DoctorStatus> =>
  apiRequest(ENDPOINTS.consoleStatus(unitId), {
    method: 'PUT',
    body: { ...body, placeId },
    schema: DoctorStatusSchema,
  });

/** A walk-in, or a booking taken over the phone or WhatsApp (joins today's list, no online fee). */
export const addEntry = (
  unitId: string,
  body: Pick<CreateClinicAppointmentRequest, 'source' | 'patientName' | 'patientPhone'>,
  placeId?: string,
): Promise<DaySheetItem> =>
  apiRequest(ENDPOINTS.consoleAppointments(unitId), {
    method: 'POST',
    body: { ...body, placeId },
    schema: DaySheetItemSchema,
  });

export const confirmAppointment = (
  unitId: string,
  appointmentId: string,
): Promise<ConfirmAppointmentResponse> =>
  apiRequest(ENDPOINTS.consoleAppointmentConfirm(unitId, appointmentId), {
    method: 'POST',
    body: {},
    schema: ConfirmAppointmentResponseSchema,
  });

/** The weekly hours of an approved clinic or doctor service. */
export const getSchedule = (unitId: string, placeId?: string): Promise<Schedule> =>
  apiRequest(ENDPOINTS.consoleSchedule(unitId), { query: { placeId }, schema: ScheduleSchema });

export const putSchedule = (
  unitId: string,
  body: PutScheduleRequest,
  placeId?: string,
): Promise<Schedule> =>
  apiRequest(ENDPOINTS.consoleSchedule(unitId), {
    method: 'PUT',
    query: { placeId },
    body,
    schema: ScheduleSchema,
  });

/** The places a doctor works at: their own, then the clinics they are linked to. */
export const getPlaces = (unitId: string): Promise<DoctorPlaces> =>
  apiRequest(ENDPOINTS.consolePlaces(unitId), { schema: DoctorPlacesSchema });

// ---- doctors at a Hospital / Clinic (affiliations) ----

export const getAffiliations = (unitId: string): Promise<AffiliationList> =>
  apiRequest(ENDPOINTS.consoleAffiliations(unitId), { schema: AffiliationListSchema });

/** Listed doctors (for a clinic) or Hospitals / Clinics (for a doctor) matching what was typed. */
export const getAffiliationCandidates = (
  unitId: string,
  q: string,
  signal?: AbortSignal,
): Promise<AffiliationCandidateList> =>
  apiRequest(ENDPOINTS.consoleAffiliationCandidates(unitId), {
    query: { q },
    schema: AffiliationCandidateListSchema,
    signal,
  });

/** A clinic invites a doctor, or a doctor asks to join a clinic. */
export const createAffiliation = (
  unitId: string,
  body: CreateAffiliationRequest,
): Promise<Affiliation> =>
  apiRequest(ENDPOINTS.consoleAffiliations(unitId), {
    method: 'POST',
    body,
    schema: AffiliationSchema,
  });

export const respondAffiliation = (
  unitId: string,
  affiliationId: string,
  decision: 'accept' | 'decline',
): Promise<Affiliation> =>
  apiRequest(ENDPOINTS.consoleAffiliationRespond(unitId, affiliationId), {
    method: 'POST',
    body: { decision },
    schema: AffiliationSchema,
  });

export const endAffiliation = (unitId: string, affiliationId: string): Promise<Affiliation> =>
  apiRequest(ENDPOINTS.consoleAffiliationEnd(unitId, affiliationId), {
    method: 'POST',
    body: {},
    schema: AffiliationSchema,
  });

export const updateAffiliation = (
  unitId: string,
  affiliationId: string,
  body: { title?: string | null; frontDesk?: FrontDeskLevel },
): Promise<Affiliation> =>
  apiRequest(ENDPOINTS.consoleAffiliation(unitId, affiliationId), {
    method: 'PATCH',
    body,
    schema: AffiliationSchema,
  });

export const doctorReviewsKey = (unitId: string) => ['console', 'reviews', unitId] as const;

/** The doctor's approved reviews, and how many are still waiting for the Doqto team. */
export const getDoctorReviews = (unitId: string): Promise<DoctorReviewsConsole> =>
  apiRequest(ENDPOINTS.consoleReviews(unitId), {
    query: { limit: 50 },
    schema: DoctorReviewsConsoleSchema,
  });

/** The one public reply to a review; the text can be changed for 48 hours. */
export const replyToReview = (
  unitId: string,
  reviewId: string,
  text: string,
): Promise<PublicReview> =>
  apiRequest(ENDPOINTS.consoleReviewReply(unitId, reviewId), {
    method: 'PUT',
    body: { text },
    schema: PublicReviewSchema,
  });

/** Applies for one or more services, each with its form. Doqto reviews each one. */
export const applyForServices = (
  applications: { kind: WorkspaceType; profile: Record<string, unknown> }[],
): Promise<Workspace[]> =>
  apiRequest(ENDPOINTS.consoleApplications, {
    method: 'POST',
    body: { applications },
    schema: z.array(WorkspaceSchema),
  });

/** Demo mode only: every service with dummy data, already approved. */
export const seedDemoServices = (): Promise<Workspace[]> =>
  apiRequest(ENDPOINTS.consoleDevSeedServices, {
    method: 'POST',
    schema: z.array(WorkspaceSchema),
  });

/** The owner deletes a service that is not live (saved, sent back or rejected). */
export const deleteWorkspace = (id: string): Promise<unknown> =>
  apiRequest(ENDPOINTS.consoleWorkspace(id), {
    method: 'DELETE',
    schema: z.object({ deleted: z.literal(true) }),
  });

/** One service with the answers already given (to fix an application sent back for changes). */
export const getWorkspace = (id: string): Promise<WorkspaceDetail> =>
  apiRequest(ENDPOINTS.consoleWorkspace(id), { schema: WorkspaceDetailSchema });

/** A legacy admin flag, or any of the eight team roles, opens the admin area. */
export function isPlatformTeam(account: {
  platformRole: 'admin' | null;
  platformRoles?: readonly string[];
}): boolean {
  return account.platformRole === 'admin' || (account.platformRoles?.length ?? 0) > 0;
}

/** Super admin and finance stay on setup until an authenticator code has been confirmed. */
export function needsAuthenticatorSetup(account: {
  platformRole: 'admin' | null;
  platformRoles?: readonly string[];
  totpEnabled?: boolean;
}): boolean {
  const roles = account.platformRoles ?? [];
  const needs =
    account.platformRole === 'admin' || roles.includes('super_admin') || roles.includes('finance');
  return needs && account.totpEnabled === false;
}

/** Where to go after signing in: the admin area for the Doqto team, otherwise by services. */
export function landingForAccount(account: {
  platformRole: 'admin' | null;
  platformRoles?: readonly string[];
  mustChangePassword?: boolean;
  totpEnabled?: boolean;
  workspaces: readonly Workspace[];
}): string {
  if (account.mustChangePassword) return changePasswordPath;
  if (needsAuthenticatorSetup(account)) return '/admin/authenticator';
  return isPlatformTeam(account) ? teamLanding(account) : landingFor(account.workspaces);
}

/** The dashboard, or My deliveries for someone who may deliver but not open the dashboard. */
function teamLanding(account: {
  platformRole: 'admin' | null;
  platformRoles?: readonly string[];
}): string {
  const may = platformPermissionsFor([
    ...(account.platformRole ? [account.platformRole] : []),
    ...(account.platformRoles ?? []),
  ]);
  return !may.includes('reports.totals') && may.includes('orders.deliver')
    ? `${adminPath}/my-deliveries`
    : adminPath;
}

/**
 * Where to go after signing in with only the services to go by. Exactly one approved service goes straight to its dashboard;
 * anyone else (nothing approved yet, or several services) sees the panel.
 */
export function landingFor(workspaces: readonly Workspace[]): string {
  const approved = workspaces.filter((w) => w.status === 'verified');
  return approved.length === 1 ? homeFor(approved[0]!.kind) : servicesPath;
}

/** The translation key for an error from the auth routes. */
export function authErrorKey(
  err: unknown,
):
  | 'authError.invalidCredentials'
  | 'authError.notVerified'
  | 'authError.exists'
  | 'authError.locked'
  | 'authError.rate'
  | 'authError.otpInvalid'
  | 'authError.otpExpired'
  | 'authError.otpLocked'
  | 'authError.suspended'
  | 'authError.totpRequired'
  | 'authError.network'
  | 'authError.generic' {
  if (isNetworkError(err)) return 'authError.network';
  if (!isApiError(err)) return 'authError.generic';
  switch (err.code) {
    case 'INVALID_CREDENTIALS':
      return 'authError.invalidCredentials';
    case 'CONTACT_NOT_VERIFIED':
      return 'authError.notVerified';
    case 'CONFLICT':
      return 'authError.exists';
    case 'RATE_LIMITED':
      return err.status === 429 &&
        typeof err.details.retryAfterSeconds === 'number' &&
        err.details.retryAfterSeconds > 120
        ? 'authError.locked'
        : 'authError.rate';
    case 'OTP_INVALID':
      return 'authError.otpInvalid';
    case 'OTP_EXPIRED':
      return 'authError.otpExpired';
    case 'OTP_LOCKED':
      return 'authError.otpLocked';
    case 'ACCOUNT_SUSPENDED':
      return 'authError.suspended';
    case 'TOTP_REQUIRED':
      return 'authError.totpRequired';
    default:
      return 'authError.generic';
  }
}
