# Phase 2 start: TM-01, TM-02, TM-03 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A super admin can invite someone by email or phone, the invitee sets their own password from a one-time link, and the super admin can change that person's roles and scope on the next request.

**Architecture:** The API role guard already does TM-01. This plan teaches the console to read `platformRoles`, then adds a team invite record and a Team page. Scope is stored now and not applied to other lists. Permission checks on every existing admin route stay in TM-06.

**Tech Stack:** NestJS + Mongoose + Jest (`apps/api`), Zod (`packages/shared`), Next.js console + Vitest (`apps/console`).

**Spec:** `docs/plans/admin-team-roles-and-stories.html` (TM-01, TM-02, TM-03) and `docs/plans/admin-team-roles-and-delivery-plan.md`. This plan replaces Tasks 3–6 of `docs/superpowers/plans/2026-11-29-admin-team-roles.md` for this slice only.

## Global Constraints

- Do not add a library. Token hashing uses Node `crypto` (`createHash('sha256')`). Passwords use the existing `PasswordService` (`scrypt$...`).
- Server decides. The Team page hiding a button is not the check. Manage routes require `team.manage` via `RequirePlatformPermission`.
- Legacy `platformRole: 'admin'` stays on old accounts and still means `super_admin` (`normalizePlatformRoles`). Do not rewrite those accounts. New team accounts do not set `platformRole`.
- A person may hold several roles. Access is the union (`platformPermissionsFor`).
- Super admin scope is always `{ mode: 'all', zoneIds: [], shopUnitIds: [] }` and cannot be narrowed.
- Scope `scoped` may list `zoneIds` and `shopUnitIds` together. Both empty means the Team page flags that person. Do not filter orders, applications or shops by scope in this plan (Phase 3).
- The last active super admin cannot lose that role. Suspended accounts do not count.
- Invite link works once and expires in 7 days (`INVITE_TTL_DAYS = 7`). The invitee sets their own password. The accept page shows the roles they were given.
- A pending invite can be resent or cancelled.
- Change of roles or scope takes effect on the next request, because `PlatformAuthGuard` reads the account from the database. Do not put roles in the JWT.
- Every role or scope change writes audit `team.member.update` with `before` and `after`. Audit rows never contain a token, a password, or a phone number.
- Outbound email and SMS are out. `LiveEmailProvider.send` throws `ProviderNotConfiguredError`. The super admin copies the link.
- Do not attach team roles to an account that already exists for that email or phone.
- English and Hindi for every new string (`apps/console/src/i18n/admin` for the Team page, `apps/console/src/i18n/messages` for the public join page).
- Unknown request fields are rejected (`400 VALIDATION_FAILED`). Follow `.strict()` on request schemas.
- Errors use the existing `CONFLICT` code with `details.reason`. Do not add an error code and do not return HTTP 410. Reasons: `INVITE_USED`, `INVITE_EXPIRED`, `INVITE_CANCELLED`, `INVITE_PENDING`, `IDENTIFIER_TAKEN`, `LAST_SUPER_ADMIN`.
- Do not build TM-04 (disable), TM-05 (matrix), TM-06 (a permission on every route, sidebar filtering, or a "Not allowed" page).
- Each task ends with the touched package's tests and `pnpm --filter <pkg> exec tsc --noEmit` clean.
- Commit only the files named in that task, and only when the user has asked for a commit. This branch already has unrelated uncommitted work.

## Calls

| Decision | Call |
| --- | --- |
| How the invite is sent | The create and resend responses include `acceptPath` (`/join-team?token=...`) once. Nothing is emailed or texted. |
| Existing provider account | `409` `IDENTIFIER_TAKEN`. The invite stays pending so it can be cancelled. Roles are not added to that account. |
| TM-01 left to build | Console only. The three API criteria already pass in `platform-auth.guard.spec.ts`. |
| Scope enforcement | Stored and editable. Not applied to other screens. |
| Super admin plus a scoped body | Stored as `mode: 'all'` with both lists empty. |
| `mode: 'all'` plus id lists | Lists are stored empty. |
| Dropping `super_admin` | Also `$unset` legacy `platformRole`, or the old `admin` flag would keep them a super admin. |

## Review Focus

- The same invite token accepted twice creates one account; the second response is `409` with `details.reason` `INVITE_USED` (Task 3).
- Removing `super_admin` from the only active super admin, including one who has only legacy `platformRole: 'admin'`, is refused and the document is unchanged (Task 6).
- No audit document contains a phone, a token, or a password (Task 3 for the invite, Task 6 for the role change).
- Accepting an invite whose email or phone already belongs to an account does not set `platformRoles` on that account (Task 3).
- A signed-in account with `platformRoles: ['verifier']` and `platformRole: null` can open `/admin`. An account with neither is sent to `/services` and the admin page is not rendered (Task 1).

---

### Task 1: Console treats the eight roles as the team (TM-01)

**Files:**
- Modify: `packages/shared/src/console-auth.ts` (`ConsoleAccountSchema`)
- Modify: `apps/api/src/console-auth/console-auth.service.ts` (`toConsoleAccount`)
- Modify: `apps/console/src/lib/auth.ts` (`landingForAccount`)
- Modify: `apps/console/src/components/shell/admin-chrome.tsx`
- Modify: `docs/plans/admin-team-roles-and-stories.html` (TM-01 tag, after the tests pass)
- Test: `apps/console/src/lib/auth.test.ts`
- Test: `apps/console/src/components/shell/admin-chrome.test.tsx`

**Interfaces:**
- Consumes: `normalizePlatformRoles` from `@doqto/shared`. `Account.platformRole` and `Account.platformRoles`.
- Produces: `ConsoleAccount.platformRoles: PlatformRole[]`. `landingForAccount` returns `'/admin'` when `platformRole === 'admin'` or `platformRoles.length > 0`, except `mustChangePassword` still returns `'/change-password'`.

- [ ] **Step 1: Write the failing tests**

In `auth.test.ts`:

```ts
it('sends any team role to the admin area (TM-01)', () => {
  expect(landingForAccount({ platformRole: null, platformRoles: ['verifier'], workspaces: [] })).toBe('/admin');
});

it('sends an account with no team role to their services (TM-01)', () => {
  expect(landingForAccount({ platformRole: null, platformRoles: [], workspaces: [] })).toBe('/services');
});
```

In `admin-chrome.test.tsx`, copy the mock style of `app-chrome.test.tsx`. One case: `getMe` returns `platformRole: null`, `platformRoles: ['verifier']`, empty `workspaces`. Expect `replace` not to be called with `'/services'`, and a nav link to be present. Second case: `platformRoles: []` and `platformRole: null`. Expect `replace` called with `'/services'` and no nav link.

- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/lib/auth.test.ts src/components/shell/admin-chrome.test.tsx` — FAIL
- [ ] **Step 3: Implement**

Add `platformRoles: z.array(z.enum(PLATFORM_ROLES))` to `ConsoleAccountSchema`. `toConsoleAccount` sets it to `normalizePlatformRoles([...(a.platformRole ? [a.platformRole] : []), ...(a.platformRoles ?? [])])`. `landingForAccount` and `AdminChrome` use the rule in Interfaces. `AdminChrome` still redirects `401` to login. A non-team account still replaces to `servicesPath` and does not receive `children`.

- [ ] **Step 4: Run the two test files, then** `pnpm --filter @doqto/shared exec tsc --noEmit` **and** `pnpm --filter @doqto/console exec tsc --noEmit` **and** `pnpm --filter @doqto/api exec tsc --noEmit` — PASS
- [ ] **Step 5: Update the TM-01 story** in `docs/plans/admin-team-roles-and-stories.html`: tag `Partial` becomes `Built`. Replace the "In the code" note with: the three acceptance lines are in the guard tests and the console now opens `/admin` for any of the eight roles. Team page, invites and a permission on every route remain TM-02 to TM-06.
- [ ] **Step 6: Commit** only if asked: `feat: let every team role open the admin area`

### Task 2: Team contract

**Files:**
- Create: `packages/shared/src/platform-team.ts`
- Modify: `packages/shared/src/index.ts` (export the new module)
- Modify: `packages/shared/src/endpoints.ts` (`ENDPOINTS.platform`)
- Modify: `packages/shared/CONTRACT.md` (a Platform team section; do not change the version number)
- Test: `packages/shared/src/platform-team.spec.ts`

**Interfaces:**
- Produces:

```ts
export const INVITE_TTL_DAYS = 7;

export const PlatformScopeSchema = z.object({
  mode: z.enum(['all', 'scoped']),
  zoneIds: z.array(ObjectIdSchema).max(50).default([]),
  shopUnitIds: z.array(ObjectIdSchema).max(100).default([]),
}).strict();

export const TeamInviteRequestSchema = z.object({
  identifier: IdentifierSchema,
  roles: z.array(z.enum(PLATFORM_ROLES)).min(1).max(8),
  scope: PlatformScopeSchema,
}).strict();

export const TeamMemberUpdateSchema = z.object({
  roles: z.array(z.enum(PLATFORM_ROLES)).min(1).max(8),
  scope: PlatformScopeSchema,
}).strict();

export const TeamInviteAcceptSchema = z.object({
  token: z.string().trim().min(20).max(200),
  name: z.string().trim().min(2).max(120),
  password: PasswordSchema,
}).strict();
```

Also export the inferred types, `TeamMemberSchema` (`id`, `name`, `roles`, `scope`, `flaggedNoScope: boolean`), `TeamInviteSchema` (`id`, `identifier`, `roles`, `scope`, `expiresAt`, `status: 'pending'`), `TeamListSchema` (`members`, `invites`), `TeamInviteCreatedSchema` (`id`, `expiresAt`, `roles`, `acceptPath`), `TeamInvitePreviewSchema` (`roles`, `expiresAt`).

Endpoints, all under `ENDPOINTS.platform`:

- `team: '/platform/team'`
- `teamMember: (id) => '/platform/team/' + id`
- `teamInvites: '/platform/team/invites'`
- `teamInvite: (id) => '/platform/team/invites/' + id`
- `teamInvitePreview: '/platform/team/invites/preview'`
- `teamInviteAccept: '/platform/team/invites/accept'`

- [ ] **Step 1: Write the failing test** that a scoped scope with one zone id and one shop id parses, `mode: 'shops'` fails, a second copy of the same role in `roles` fails, and `INVITE_TTL_DAYS` is `7`.
- [ ] **Step 2: Run** `pnpm --filter @doqto/shared exec vitest run src/platform-team.spec.ts` — FAIL
- [ ] **Step 3: Implement** the schemas, the unique-roles refine (`new Set(roles).size === roles.length`, message `Roles must not repeat`), the endpoints, the export, and a short CONTRACT section listing the six paths and the six `details.reason` values.
- [ ] **Step 4: Re-run the spec and** `pnpm --filter @doqto/shared exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: add the admin team contract`

### Task 3: Invite API (TM-02)

**Files:**
- Create: `apps/api/src/console-auth/team-invite.schema.ts`
- Create: `apps/api/src/console-auth/team.service.ts`
- Create: `apps/api/src/console-auth/team.controller.ts`
- Create: `apps/api/src/console-auth/team-invite-public.controller.ts`
- Modify: `apps/api/src/console-auth/account.schema.ts` (`platformScope`)
- Modify: `apps/api/src/console-auth/console-auth.module.ts` (register the providers and both controllers; `AuditModule` is already global enough to inject `AuditService` — import it if the module does not already)
- Test: `apps/api/src/console-auth/team.service.spec.ts`

**Interfaces:**
- Consumes: Task 2 schemas, `PasswordService.hash`, `AuditService.record`, `RequirePlatformPermission('team.manage')`, `PlatformAuthGuard`.
- Produces:

```ts
invite(actorId: string, body: unknown): Promise<{ id: string; expiresAt: string; roles: string[]; acceptPath: string }>
preview(token: string): Promise<{ roles: string[]; expiresAt: string }>
accept(body: unknown): Promise<{ id: string }>
cancel(actorId: string, id: string): Promise<{ cancelled: true }>
resend(actorId: string, id: string): Promise<{ id: string; expiresAt: string; roles: string[]; acceptPath: string }>
list(): Promise<TeamList>
```

`acceptPath` is `/join-team?token=` plus the raw token. The raw token is returned only from `invite` and `resend`.

- [ ] **Step 1: Write the failing tests**

```ts
it('accepts an invite once (TM-02)', async () => {
  const created = await service.invite(actorId, { identifier: 'a@doqto.test', roles: ['verifier'], scope: scoped });
  const first = await service.accept({ token: tokenFrom(created.acceptPath), name: 'Anita Rao', password: 'Correcthorse1' });
  expect(first.id).toHaveLength(24);
  await expect(service.accept({ token: tokenFrom(created.acceptPath), name: 'Anita Rao', password: 'Correcthorse1' }))
    .rejects.toMatchObject({ status: 409, response: { details: { reason: 'INVITE_USED' } } });
});

it('rejects an invite older than 7 days (TM-02)', async () => { /* expiresAt in the past → 409 INVITE_EXPIRED */ });

it('does not attach roles to an existing account (TM-02)', async () => {
  // account already has this email and no platformRoles
  await expect(service.accept(/* matching invite */)).rejects.toMatchObject({
    status: 409,
    response: { details: { reason: 'IDENTIFIER_TAKEN' } },
  });
  expect(existing.platformRoles).toBeUndefined();
});

it('stores a hash, never the token, and the audit has no phone (TM-02)', async () => {
  const created = await service.invite(actorId, { identifier: '+919876543210', roles: ['delivery'], scope: scoped });
  expect(JSON.stringify(inviteDoc)).not.toContain(tokenFrom(created.acceptPath));
  expect(JSON.stringify(auditRows)).not.toContain('+919876543210');
  expect(JSON.stringify(auditRows)).not.toContain('token');
});
```

Adjust the exception matcher to however `AppException.getResponse()` is asserted in nearby specs (`pharmacy-admin-orders.service.spec.ts` uses a small `code()` helper). Assert `details.reason`, not the message.

- [ ] **Step 2: Run** `pnpm --filter @doqto/api exec jest src/console-auth/team.service.spec.ts --watchman=false` — FAIL
- [ ] **Step 3: Implement**

`teamInvites` collection, strict schema: `identifier`, `channel: 'email' | 'phone'`, `roles`, `scope`, `tokenHash`, `expiresAt`, `createdBy`, optional `usedAt`, `usedByAccountId`, `cancelledAt`. Unique index on `tokenHash`. Partial unique index on `identifier` where `usedAt` and `cancelledAt` are absent.

`invite`: lower-case emails. Hash `randomBytes(32)` base64url with sha256 hex. Expiry is now plus 7 days. A duplicate pending identifier becomes `409` `INVITE_PENDING`. If `roles` contains `super_admin`, or `scope.mode` is `all`, store `{ mode: 'all', zoneIds: [], shopUnitIds: [] }`. Audit `team.invite.create` with `after: { roles, scope }` only.

`preview`: unknown token is `404`. Used, expired or cancelled is the matching `409` and does not change the document.

`accept`: same checks. If an account already has that email or phone, `409` `IDENTIFIER_TAKEN` and leave the invite pending. Otherwise create the account with `PasswordService.hash`, `contactVerifiedAt` now, `mustChangePassword: false`, `platformRoles`, `platformScope`. Do not set `platformRole`. Then set `usedAt` and `usedByAccountId`. Audit `team.invite.accept` with `after: { roles }` and no identifier when the channel is phone.

`resend`: pending only, including expired. New hash, new expiry, return a new `acceptPath`. Audit `team.invite.resend` with no token.

`cancel`: pending only. Set `cancelledAt`. Used invites return `409` `INVITE_USED`.

`list`: members are accounts with a legacy `platformRole` or a non-empty `platformRoles`. Invites are those with neither `usedAt` nor `cancelledAt`. `flaggedNoScope` is true when the normalized roles do not include `super_admin` and `mode` is `scoped` and both id lists are empty.

Manage controller: `@Public()`, `@UseGuards(PlatformAuthGuard)`, `@RequirePlatformPermission('team.manage')`, routes from `ENDPOINTS.platform`. Public controller: `@Public()`, no platform guard, `GET preview` and `POST accept`.

- [ ] **Step 4: Re-run the spec and** `pnpm --filter @doqto/api exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: invite an admin team member`

### Task 4: Team page (TM-02 console)

**Files:**
- Create: `apps/console/src/app/(app)/admin/team/page.tsx`
- Create: `apps/console/src/components/admin/team.tsx`
- Create: `apps/console/src/components/admin/team.test.tsx`
- Modify: `apps/console/src/lib/admin-api.ts` (team client functions)
- Modify: `apps/console/src/lib/admin-config.ts` (nav item `team`, href `/admin/team`, in the overview group)
- Modify: `apps/console/src/i18n/admin/en.ts` and `hi.ts` (`nav.team`, `areas.team.title`, `areas.team.description`, and the team form strings below)

**Interfaces:**
- Consumes: `ENDPOINTS.platform.team`, `.teamInvites`, `.teamInvite(id)` and the list/create schemas from Task 2. `listZones` already in `admin-api.ts`.
- Produces: a page that lists members and pending invites, and can invite, resend and cancel.

Copy to use, in both languages:

- `team.sent`: `Invite sent. It expires in 7 days.`
- `team.link`: `Copy this link. It is shown only once.`
- `team.noScope`: `No area assigned`
- Hindi equivalents with the same `{name}` placeholders if any are added. Do not invent extra placeholders.

- [ ] **Step 1: Write the failing component test** that submitting email `a@doqto.test`, role `verifier`, and scope `{ mode: 'scoped', zoneIds: ['a'.repeat(24)], shopUnitIds: [] }` calls the invite endpoint and shows `team.sent` and `team.link`.
- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/components/admin/team.test.tsx src/i18n/admin-messages.test.ts` — FAIL
- [ ] **Step 3: Implement** the page using the form pattern in `zones.tsx`. Role checkboxes for the eight `PLATFORM_ROLES`. Scope is All, or Scoped with zone checkboxes from `listZones` plus an optional textarea of shop ids split on whitespace or commas. Choosing `super_admin` forces All and disables the scope controls. After a successful invite or resend, show `acceptPath` in a readonly field. Pending rows have Resend and Cancel. A member with `flaggedNoScope` shows `team.noScope`. Add the nav keys the admin message test requires.
- [ ] **Step 4: Re-run those two files and** `pnpm --filter @doqto/console exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: add the admin team page`

### Task 5: Join page (TM-02)

**Files:**
- Create: `apps/console/src/app/(auth)/join-team/page.tsx`
- Create: `apps/console/src/components/auth/join-team-card.tsx`
- Create: `apps/console/src/components/auth/join-team-card.test.tsx`
- Modify: `apps/console/src/i18n/messages/en.ts` and `hi.ts`

**Interfaces:**
- Consumes: `ENDPOINTS.platform.teamInvitePreview` (`GET` with query `token`) and `teamInviteAccept` (`POST`). No console session.
- Produces: a public page. It shows the roles from the preview, then a name and password form. Success sends the person to `/login`.

Copy:

- `teamJoin.roles`: `You are invited as {roles}.`
- `teamJoin.expired`: `This invite has expired.`
- `teamJoin.used`: `This invite has already been used.`
- Hindi with the same `{roles}` placeholder.

- [ ] **Step 1: Write the failing test.** Preview roles `['verifier', 'support']` render `teamJoin.roles` with those two names. Submitting name `Anita Rao` and password `Correcthorse1` posts `{ token, name, password }` and then `replace('/login')`. A preview error whose `details.reason` is `INVITE_EXPIRED` shows `teamJoin.expired` and no password field.
- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/components/auth/join-team-card.test.tsx src/i18n/messages.test.ts` — FAIL
- [ ] **Step 3: Implement.** Read `token` from `useSearchParams`. Do not log it. Map `INVITE_USED` and `INVITE_CANCELLED` to `teamJoin.used`, and `INVITE_EXPIRED` to `teamJoin.expired`.
- [ ] **Step 4: Re-run and** `pnpm --filter @doqto/console exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: let an invitee set their team password`

### Task 6: Change role and scope (TM-03)

**Files:**
- Modify: `apps/api/src/console-auth/team.service.ts`, `team.controller.ts`
- Modify: `apps/console/src/components/admin/team.tsx`, `team.test.tsx`, `apps/console/src/lib/admin-api.ts`
- Modify: `apps/api/src/console-auth/platform-auth.guard.spec.ts`
- Test: `apps/api/src/console-auth/team.service.spec.ts`

**Interfaces:**
- Consumes: `TeamMemberUpdateSchema`, `ENDPOINTS.platform.teamMember(id)` as `PUT`.
- Produces: `TeamService.update(actorId: string, id: string, body: unknown): Promise<TeamMember>`. Audit action `team.member.update`, entity `account`, `before` and `after` each `{ roles, scope }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('refuses to remove the last super admin (TM-03)', async () => {
  await expect(service.update(actorId, onlyAdminId, { roles: ['verifier'], scope: all }))
    .rejects.toMatchObject({ status: 409, response: { details: { reason: 'LAST_SUPER_ADMIN' } } });
  expect(onlyAdmin.platformRole).toBe('admin');
  expect(onlyAdmin.platformRoles).toBeUndefined();
});

it('writes before and after, and clears the legacy admin flag (TM-03)', async () => {
  // two active super admins; the one being edited has phone +919876543210
  expect(audit.before).toEqual({ roles: ['super_admin'], scope: all });
  expect(audit.after).toEqual({ roles: ['verifier'], scope: scoped });
  expect(updated.platformRole).toBeUndefined();
  expect(JSON.stringify(auditRows)).not.toContain('+919876543210');
});

it('a role change is visible on the next guard check (TM-03)', async () => {
  // same PlatformAuthGuard spec style: first call with verifier is 403 on a plain route;
  // mutate the stub account to super_admin; the next call passes.
});
```

The guard test belongs in `platform-auth.guard.spec.ts`, using the existing in-memory account stub, not a JWT claim.

Also a component test: saving a member calls `PUT` with the edited roles and scope, and a `409` `LAST_SUPER_ADMIN` shows `team.lastSuperAdmin` (`You cannot remove the last super admin.` / the Hindi line).

- [ ] **Step 2: Run** `pnpm --filter @doqto/api exec jest src/console-auth/team.service.spec.ts src/console-auth/platform-auth.guard.spec.ts --watchman=false` **and the team component test** — FAIL
- [ ] **Step 3: Implement**

`update` loads the member. Count other active accounts that `normalizePlatformRoles` treats as `super_admin`. If this change would leave zero, throw `LAST_SUPER_ADMIN` and do not write. Otherwise set `platformRoles` to the normalized list. Force scope to `all` with empty lists when the list contains `super_admin` or the submitted mode is `all`. `$unset` `platformRole` when `super_admin` is no longer in the list. Audit before and after. The Team page gets an edit form on each member row, same role and scope controls as the invite form.

- [ ] **Step 4: Re-run the API specs and** `pnpm --filter @doqto/console exec vitest run src/components/admin/team.test.tsx` **and both** `tsc --noEmit` — PASS
- [ ] **Step 5: Mark TM-02 and TM-03 `Built`** in `docs/plans/admin-team-roles-and-stories.html`.
- [ ] **Step 6: Commit** only if asked: `feat: edit an admin member role and scope`

## Self-review

- Spec coverage: TM-01's three lines are the existing guard tests plus Task 1. TM-02's link, 7 days, own password, shown roles, resend and cancel are Tasks 3–5. TM-03's next request, audit, and last super admin are Task 6. TM-04, TM-05 and TM-06 are named as out of this plan.
- Step scan: each step names the assertion, the command, or the signature. Schema bodies that are the contract itself are in Task 2's Interfaces, which later tasks consume by name.
- Type consistency: `acceptPath`, `flaggedNoScope`, `PlatformScopeSchema`, and `details.reason` values are the same names in Tasks 2 through 6.
- Review Focus: the five lines are tested in Tasks 1, 3 and 6.
- Proportion: request and response bodies are named, not transcribed into controllers.

## Suggested order

Task 1, then 2, then 3, then 4 and 5 (5 needs Task 3; it does not need Task 4), then 6.
