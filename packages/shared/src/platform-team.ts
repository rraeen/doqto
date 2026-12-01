import { z } from 'zod';
import { ObjectIdSchema } from './common';
import { IdentifierSchema, PasswordSchema } from './console-auth';
import { PLATFORM_PERMISSIONS, PLATFORM_ROLES } from './platform-roles';

/** How long an admin-team invite link works. */
export const INVITE_TTL_DAYS = 7;

/** What a team member may see. `all` is everything. `scoped` is the union of the two lists. */
export const PlatformScopeSchema = z
  .object({
    mode: z.enum(['all', 'scoped']),
    zoneIds: z.array(ObjectIdSchema).max(50).default([]),
    shopUnitIds: z.array(ObjectIdSchema).max(100).default([]),
  })
  .strict();
export type PlatformScope = z.infer<typeof PlatformScopeSchema>;

const TeamRolesSchema = z
  .array(z.enum(PLATFORM_ROLES))
  .min(1)
  .max(8)
  .refine((roles) => new Set(roles).size === roles.length, 'Roles must not repeat');

/** `POST /platform/team/invites`: a super admin invites someone by email or phone. */
export const TeamInviteRequestSchema = z
  .object({
    identifier: IdentifierSchema,
    roles: TeamRolesSchema,
    scope: PlatformScopeSchema,
  })
  .strict();
export type TeamInviteRequest = z.infer<typeof TeamInviteRequestSchema>;

/** `PUT /platform/team/:id`: replace roles and scope. */
export const TeamMemberUpdateSchema = z
  .object({
    roles: TeamRolesSchema,
    scope: PlatformScopeSchema,
  })
  .strict();
export type TeamMemberUpdate = z.infer<typeof TeamMemberUpdateSchema>;

/** `POST /platform/team/:id/disable`. One choice for every open delivery, or neither when there is none. */
export const TeamDisableSchema = z
  .object({
    release: z.literal(true).optional(),
    reassignTo: ObjectIdSchema.optional(),
  })
  .strict()
  .refine((body) => !(body.release && body.reassignTo), 'Choose release or reassignTo');
export type TeamDisable = z.infer<typeof TeamDisableSchema>;

/** `GET /platform/team` filters. Set any of them and suspended people drop out. */
export const TeamListQuerySchema = z
  .object({
    role: z.enum(PLATFORM_ROLES).optional(),
    zoneId: ObjectIdSchema.optional(),
    permission: z.enum(PLATFORM_PERMISSIONS).optional(),
  })
  .strict();
export type TeamListQuery = z.infer<typeof TeamListQuerySchema>;

/** `POST /platform/team/invites/accept`: the invitee sets their own password. */
export const TeamInviteAcceptSchema = z
  .object({
    token: z.string().trim().min(20).max(200),
    name: z.string().trim().min(2).max(120),
    password: PasswordSchema,
  })
  .strict();
export type TeamInviteAccept = z.infer<typeof TeamInviteAcceptSchema>;

export const TeamMemberSchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  roles: z.array(z.enum(PLATFORM_ROLES)),
  scope: PlatformScopeSchema,
  status: z.enum(['active', 'suspended']),
  lastLoginAt: z.string().nullable(),
  flaggedNoScope: z.boolean(),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const TeamInviteSchema = z.object({
  id: ObjectIdSchema,
  identifier: z.string(),
  roles: z.array(z.enum(PLATFORM_ROLES)),
  scope: PlatformScopeSchema,
  expiresAt: z.string(),
  status: z.literal('pending'),
});
export type TeamInvite = z.infer<typeof TeamInviteSchema>;

export const TeamListSchema = z.object({
  members: z.array(TeamMemberSchema),
  invites: z.array(TeamInviteSchema),
});
export type TeamList = z.infer<typeof TeamListSchema>;

/** Returned once, from create and resend. `acceptPath` contains the raw token. */
export const TeamInviteCreatedSchema = z.object({
  id: ObjectIdSchema,
  expiresAt: z.string(),
  roles: z.array(z.enum(PLATFORM_ROLES)),
  acceptPath: z.string(),
});
export type TeamInviteCreated = z.infer<typeof TeamInviteCreatedSchema>;

/** `GET /platform/team/invites/preview`: roles only. Does not use the invite. */
export const TeamInvitePreviewSchema = z.object({
  roles: z.array(z.enum(PLATFORM_ROLES)),
  expiresAt: z.string(),
});
export type TeamInvitePreview = z.infer<typeof TeamInvitePreviewSchema>;
