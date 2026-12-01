# TM-04, TM-05, TM-06 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A super admin can disable someone only after their open deliveries are moved, can see who currently holds each permission, and every `/platform` route rejects a role that lacks its one permission.

**Architecture:** Disable sets the existing account status `suspended` and revokes console sessions. The guard already reads status from the database, so the next request is signed out. Open work is a pharmacy order in `out_for_delivery` whose `deliveryStaffId` is that person. The matrix is a filter on the team list. TM-06 adds `@RequirePlatformPermission` to existing controllers and hides admin nav items the signed-in roles do not grant. It does not change what those services do.

**Tech Stack:** NestJS + Mongoose + Jest (`apps/api`), Zod (`packages/shared`), Next.js console + Vitest (`apps/console`).

**Spec:** `docs/plans/admin-team-roles-and-stories.html` (TM-04, TM-05, TM-06). This plan replaces Tasks 7, 8 and 10 of `docs/superpowers/plans/2026-11-29-admin-team-roles.md`.

**Depends on:** `docs/superpowers/plans/2026-11-29-admin-team-phase-2-start.md` (TM-01, TM-02, TM-03), which is in progress. Do not start Task 1 until `apps/api/src/console-auth/team.service.ts`, `team.controller.ts` and `apps/console/src/components/admin/team.tsx` exist. Do not start Task 5 until `AdminChrome` renders children for any `platformRoles` entry (phase-2 Task 1). Do not rebuild invites, role edits, or the join page.

## Global Constraints

- Do not add a library. Do not add a permission or a role. The 22 `PLATFORM_PERMISSIONS` and 8 `PLATFORM_ROLES` stay.
- Server decides. Hiding a nav item is not the check. One permission per `/platform` route, from the table in this plan.
- Errors stay `409` `CONFLICT` with `details.reason`. Do not add an error code. New reasons: `OPEN_DELIVERIES`, `NOT_A_DELIVERY_PERSON`, `SAME_PERSON`, `ALREADY_DISABLED`. `LAST_SUPER_ADMIN` is already defined.
- `OPEN_DELIVERIES` details are `{ reason, orders: [{ id, number }] }`. No phone, address, items, or OTP.
- Disabled means `status: 'suspended'`. Do not add a status. Do not delete the account. Do not change `name`, email, phone, or `platformRoles`.
- The last active super admin cannot be disabled. Suspended accounts do not count. Legacy `platformRole: 'admin'` still counts as `super_admin`.
- A role or scope change from TM-03 is untouched. Disable writes audit `team.member.disable` with `before` and `after` of `{ status, roles }` only.
- Order audits use `before` and `after` of `{ status, deliveryStaffId }` only.
- Audit rows and order updates never contain a phone, a token, a password, an address, or medicine names.
- Scope is still not applied to orders, applications, or shops (Phase 3).
- English and Hindi for every new string (`apps/console/src/i18n/admin/en.ts` and `hi.ts`). Placeholders match.
- Unknown request fields are rejected (`400 VALIDATION_FAILED`). Request schemas stay `.strict()`.
- Commit only the files named in that task, and only when the user has asked for a commit.
- Each task ends with the touched package's tests and `pnpm --filter <pkg> exec tsc --noEmit` clean.

## Calls

| Decision | Call |
| --- | --- |
| What "open assigned delivery" means | `pharmacyOrders` where `deliveryStaffId` is this account and `status` is `out_for_delivery`. A `delivered` order keeps `deliveryStaffId` and does not block. Lab bookings are not deliveries. |
| One step for many orders | One choice moves every open order. There is no per-order split. |
| Re-assign | Body `reassignTo`. Target is a different active account whose `normalizePlatformRoles` includes `delivery`. Status stays `out_for_delivery`. Only `deliveryStaffId` changes. |
| Return to the queue | Body `release: true`. Status becomes `dispatched`, `deliveryStaffId` becomes `null`. Add the transition `out_for_delivery` → `dispatched` for actor `doqto_delivery`. No patient or shop notification for this move. |
| Neither field, and open orders exist | `409` `OPEN_DELIVERIES`. The account and the orders stay as they were. |
| No open orders | Body `{}` disables. `release` or `reassignTo` on that call is `400`. |
| Both `release` and `reassignTo` | `400`. |
| Signed out | Set `suspended`, then `AccountSessionService.revokeAll`. The guard already returns 401 when `status !== 'active'`. |
| Who the matrix counts | Active accounts only when `role`, `zoneId`, or `permission` is set. The unfiltered team list still includes suspended people. |
| Zone filter | A person matches when `platformScope.mode` is `all` (including a legacy admin with no scope) or `zoneIds` contains `zoneId`. |
| Permission filter | `platformPermissionsFor(roles)` includes it. Several filters AND together. |
| Last sign-in | Existing `account.lastLoginAt`. Do not add a field and do not change login. |
| Nav permission source | `platformPermissionsFor(me.platformRoles)` in the console. `GET /platform/me` stays the API's own copy. |
| Forbidden page | Stay on the URL. Replace the page with "Not allowed". Do not add a redirect. |
| Commission read vs write | `GET` commission history is `providers.read` so a verifier's pharmacy page still loads. `PUT` commission is `fees.manage`. |
| Cash refund and OTP unlock | `orders.cancel`, same as cancel. |
| Delivery role and the order list | `GET /platform/pharmacy-orders` is `orders.read`. Delivery does not have it. Their own page is DL-04, which this plan does not build. |

## Permission on each platform route

A route not in this table, on a controller that uses `PlatformAuthGuard`, is a bug in Task 5. `TeamInvitePublicController` preview and accept stay public and are not in this table.

| Controller method | Permission |
| --- | --- |
| `PlatformMeController.me` | any team role (`@AnyPlatformRole`, already) |
| `ZonesController` `list`, `create`, `update`, `remove` | `zones.manage` |
| `PlatformApplicationsController` `list`, `one` | `applications.read` |
| `PlatformApplicationsController` `decide`, `remove` | `applications.decide` |
| `PlatformProfileChangesController` `list`, `one`, `decide` | `profilechanges.decide` |
| `PlatformReviewsController` `list`, `approve`, `reject` | `reviews.moderate` |
| `PharmacyAdminController` `list`, `one`, `products` | `providers.read` |
| `PharmacyAdminController` `hide`, `restore`, `suspend`, `reinstate` | `providers.suspend` |
| `PharmacyAdminController` `commissionHistory` | `providers.read` |
| `PharmacyAdminController` `setCommission` | `fees.manage` |
| `PharmacyAdminOrdersController` `list`, `one` | `orders.read` |
| `PharmacyAdminOrdersController` `outForDelivery`, `deliver` | `orders.deliver` |
| `PharmacyAdminOrdersController` `unlock`, `codRefund`, `cancel` | `orders.cancel` |
| `PharmacyAdminDisputesController` `list`, `one`, `resolve` | `disputes.resolve` |
| `PharmacyAdminSettlementsController` `list`, `export`, `generate`, `generateAll`, `one`, `pay` | `settlements.manage` |
| `PharmacyCashController` `day`, `deposit` | `cash.manage` |
| `PharmacyDeliveryFeeController` `get`, `set` | `fees.manage` |
| Team manage methods, including `disable` from Task 1 (`list`, `invite`, `cancel`, `resend`, `update`, `disable`) | `team.manage` |

`console/*`, `me/*`, `admin/doctors` and `admin/notifications` are not `/platform` routes. Leave them.

## Sidebar permission

Add `permission: PlatformPermission` on every `AreaItem`. The item is shown when `platformPermissionsFor` includes it. Longest matching href wins. `href === '/admin'` matches only the exact path.

| Area key | Permission |
| --- | --- |
| `dashboard` | `reports.totals` |
| `requests` | `applications.read` |
| `profileChanges` | `profilechanges.decide` |
| `doctors`, `clinics`, `labs`, `pharmacies` | `providers.read` |
| `zones` | `zones.manage` |
| `bookings` | `orders.read` |
| `reviews` | `reviews.moderate` |
| `pharmacyOrders` | `orders.read` |
| `pharmacyDisputes` | `disputes.resolve` |
| `payments` | `payments.read` |
| `pharmacySettlements` | `settlements.manage` |
| `pharmacyCash` | `cash.manage` |
| `pharmacyDeliveryFees` | `fees.manage` |
| `notifications`, `settings` | `settings.manage` |
| `audit` | `audit.read` |
| `team` (added by the phase-2 plan) | `team.manage` |

A delivery account has none of these, so `/admin` shows "Not allowed" and no nav items. That is expected until DL-04.

## Review Focus

- Disable with an `out_for_delivery` order and body `{}` changes neither the account nor `deliveryStaffId` (Task 1).
- A `delivered` order that still has `deliveryStaffId` does not block disable, and `name` is unchanged (Task 1).
- Disabling the only active super admin is refused. A second super admin who is already `suspended` does not count (Task 1).
- `permission=payments.read` returns an active finance account and an active super admin, and not a verifier. A person scoped to zone B is absent for `zoneId` of zone A. Mode `all` is present for every zone (Task 3).
- `GET /platform/pharmacy-orders` passes for support and returns 403 `Not allowed for your role` for delivery. A verifier opening `/admin/payments` sees "Not allowed" and no payments heading (Tasks 5 and 6).

---

### Task 1: Disable and offboard (TM-04 API)

**Files:**
- Modify: `packages/shared/src/platform-team.ts` (schema and endpoint from the phase-2 plan)
- Modify: `packages/shared/src/endpoints.ts` if the disable path is not next to the other team paths
- Modify: `packages/shared/src/platform-team.spec.ts`
- Modify: `packages/shared/src/pharmacy-orders.ts` (`out_for_delivery` → `dispatched` for `doqto_delivery`)
- Modify: `packages/shared/src/pharmacy-orders.spec.ts` (one `ALLOWED` row)
- Modify: `packages/shared/CONTRACT.md` (the new reason values and the disable path; do not change the version)
- Modify: `apps/api/src/console-auth/team.service.ts`, `team.controller.ts`
- Modify: `apps/api/src/console-auth/team.service.spec.ts`
- Test: `apps/api/src/console-auth/platform-auth.guard.spec.ts` (suspended account)

**Interfaces:**
- Consumes: `TeamService` from the phase-2 plan, `AccountSessionService.revokeAll(accountId: string)`, `AuditService.record`, `PharmacyOrder` model (global `DatabaseModule`). Do not import `PharmacyOrdersModule` into `ConsoleAuthModule`.
- Produces:

```ts
export const TeamDisableSchema = z.object({
  release: z.literal(true).optional(),
  reassignTo: ObjectIdSchema.optional(),
}).strict();

disable(actorId: string, id: string, body: unknown): Promise<TeamMember>
```

`ENDPOINTS.platform.teamMemberDisable(id)` is `POST /platform/team/:id/disable`. `TeamMember.status` is `'active' | 'suspended'`. The phase-2 list mapper sets it from the account.

- [ ] **Step 1: Write the failing tests**

In `platform-team.spec.ts`: `{}` parses, `{ release: true, reassignTo: id }` fails, and `{ extra: 1 }` fails.

In `pharmacy-orders.spec.ts`, add `['out_for_delivery', 'dispatched', 'doqto_delivery']` to `ALLOWED`.

In `team.service.spec.ts`:

```ts
it('refuses to disable while an order is out for delivery (TM-04)', async () => {
  await expect(service.disable(actorId, riderId, {})).rejects.toMatchObject({
    status: 409,
    code: 'CONFLICT',
    details: { reason: 'OPEN_DELIVERIES', orders: [{ id: orderId, number: 'PH-20261129-0001' }] },
  });
  expect(account.status).toBe('active');
  expect(String(order.deliveryStaffId)).toBe(riderId);
});

it('does not treat a delivered order as open work (TM-04)', async () => {
  const member = await service.disable(actorId, riderId, {});
  expect(member.status).toBe('suspended');
  expect(account.name).toBe('Anita Rao');
  expect(account.platformRoles).toEqual(['delivery']);
});

it('returns every open order to the queue, then disables (TM-04)', async () => {
  const member = await service.disable(actorId, riderId, { release: true });
  expect(member.status).toBe('suspended');
  expect(order.status).toBe('dispatched');
  expect(order.deliveryStaffId).toBeNull();
  expect(JSON.stringify(auditRows)).not.toContain('+919876543210');
});

it('re-assigns only to an active delivery person (TM-04)', async () => {
  await expect(service.disable(actorId, riderId, { reassignTo: verifierId })).rejects.toMatchObject({
    details: { reason: 'NOT_A_DELIVERY_PERSON' },
  });
  expect(account.status).toBe('active');
  const moved = await service.disable(actorId, riderId, { reassignTo: otherRiderId });
  expect(moved.status).toBe('suspended');
  expect(String(order.deliveryStaffId)).toBe(otherRiderId);
  expect(order.status).toBe('out_for_delivery');
});

it('refuses the last active super admin (TM-04)', async () => {
  await expect(service.disable(actorId, onlyAdminId, {})).rejects.toMatchObject({
    details: { reason: 'LAST_SUPER_ADMIN' },
  });
  expect(onlyAdmin.status).toBe('active');
  expect(onlyAdmin.platformRole).toBe('admin');
});
```

The last-super-admin fixture has one active legacy admin and one `suspended` super admin. `SAME_PERSON` is the reason when `reassignTo` is the person being disabled. `ALREADY_DISABLED` when `status` is already `suspended`, and the document is unchanged. `revokeAll` is called with the disabled id only after the status write.

In `platform-auth.guard.spec.ts`, an account with `status: 'suspended'` and `platformRole: 'admin'` gets 401 on the next check.

- [ ] **Step 2: Run** `pnpm --filter @doqto/shared exec vitest run src/platform-team.spec.ts src/pharmacy-orders.spec.ts` **and** `pnpm --filter @doqto/api exec jest src/console-auth/team.service.spec.ts src/console-auth/platform-auth.guard.spec.ts --watchman=false` — FAIL
- [ ] **Step 3: Implement**

Add the transition. `disable` parses `TeamDisableSchema`. Load the member or `404`. Count other active super admins the same way `update` does. List open orders with `deliveryStaffId` and `status: 'out_for_delivery'`. Apply the Calls table. Release and re-assign use `findOneAndUpdate` with condition `{ _id, status: 'out_for_delivery', deliveryStaffId }`. Push `statusHistory` only for the release (`status: 'dispatched'`, actor `doqto_delivery`, note `Returned to the queue`). Do not call `notifications.onOrderChange`. If a matched update returns null, throw `409` `ORDER_CHANGED` and do not suspend. Then set `status: 'suspended'`, `revokeAll`, and audit `team.member.disable`. Audit each order as `pharmacy.order.return_to_queue` or `pharmacy.order.reassign`. Controller: `@Post` on `teamMemberDisable`, same guard and `team.manage` decorator as the other manage routes. `list` includes `status`.

- [ ] **Step 4: Re-run both commands and** `pnpm --filter @doqto/shared exec tsc --noEmit` **and** `pnpm --filter @doqto/api exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: disable an admin and move their open deliveries`

### Task 2: Disable on the Team page (TM-04 console)

**Files:**
- Modify: `apps/console/src/components/admin/team.tsx`, `team.test.tsx`
- Modify: `apps/console/src/lib/admin-api.ts`
- Modify: `apps/console/src/i18n/admin/en.ts`, `hi.ts`

**Interfaces:**
- Consumes: `POST ENDPOINTS.platform.teamMemberDisable(id)` and `TeamDisableSchema`.
- Produces: a Disable control on each active member. Suspended rows show status and no Disable control.

Copy, English then Hindi:

- `team.disable`: `Disable` / `निष्क्रिय करें`
- `team.openDeliveries`: `These orders are still with them. Re-assign them or return them to the queue.` / `ये ऑर्डर अभी इन्हीं के पास हैं। इन्हें किसी और को दें, या कतार में लौटाएँ।`
- `team.release`: `Return to the queue` / `कतार में लौटाएँ`
- `team.reassign`: `Re-assign to` / `इन्हें दें`
- `team.disabled`: `{name} is disabled. They stay in the list.` / `{name} निष्क्रिय हैं। सूची में रहेंगे।`
- `team.alreadyDisabled`: `This person is already disabled.` / `यह व्यक्ति पहले से निष्क्रिय है।`

- [ ] **Step 1: Write the failing component test.** A member with an open order: the first disable post is `{}` and the response is `409` `OPEN_DELIVERIES` with number `PH-20261129-0001`. The screen shows `team.openDeliveries` and that number. Choosing Return to the queue posts `{ release: true }`. Choosing another delivery member posts `{ reassignTo }` of that id. A `409` `LAST_SUPER_ADMIN` shows `team.lastSuperAdmin`. A suspended member has no Disable button.
- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/components/admin/team.test.tsx src/i18n/admin-messages.test.ts` — FAIL
- [ ] **Step 3: Implement.** The re-assign select lists other active members whose roles include `delivery`. After success, show `team.disabled` and keep the row.
- [ ] **Step 4: Re-run and** `pnpm --filter @doqto/console exec tsc --noEmit` — PASS
- [ ] **Step 5: Mark TM-04 `Built`** in `docs/plans/admin-team-roles-and-stories.html`.
- [ ] **Step 6: Commit** only if asked: `feat: disable a team member from the team page`

### Task 3: Who can do what (TM-05 API)

**Files:**
- Modify: `packages/shared/src/platform-team.ts`, `platform-team.spec.ts`, `CONTRACT.md`
- Modify: `apps/api/src/console-auth/team.service.ts`, `team.controller.ts`, `team.service.spec.ts`

**Interfaces:**
- Consumes: `platformPermissionsFor`, `normalizePlatformRoles`, `account.lastLoginAt`.
- Produces: `TeamService.list(query: unknown)` accepts

```ts
export const TeamListQuerySchema = z.object({
  role: z.enum(PLATFORM_ROLES).optional(),
  zoneId: ObjectIdSchema.optional(),
  permission: z.enum(PLATFORM_PERMISSIONS).optional(),
}).strict();
```

`TeamMember.lastLoginAt` is `string | null` (ISO from `lastLoginAt`, else `null`). A filtered list returns active accounts only. An empty query returns active and suspended, which is the team page.

- [ ] **Step 1: Write the failing tests**

```ts
it('answers who can see payments (TM-05)', async () => {
  const list = await service.list({ permission: 'payments.read' });
  expect(list.members.map((m) => m.id).sort()).toEqual([financeId, superId].sort());
  expect(list.members.find((m) => m.id === financeId)?.lastLoginAt).toBe('2026-11-29T08:00:00.000Z');
});

it('filters by zone and does not treat another zone as a match (TM-05)', async () => {
  const list = await service.list({ zoneId });
  expect(list.members.map((m) => m.id)).toEqual(expect.arrayContaining([superId, inZoneId]));
  expect(list.members.map((m) => m.id)).not.toContain(otherZoneId);
});

it('leaves a suspended finance person out of the permission filter (TM-05)', async () => {
  const list = await service.list({ permission: 'payments.read' });
  expect(list.members.map((m) => m.id)).not.toContain(suspendedFinanceId);
  const everyone = await service.list({});
  expect(everyone.members.map((m) => m.id)).toContain(suspendedFinanceId);
});
```

Also: `role=verifier` plus `permission=payments.read` returns nobody. A legacy `platformRole: 'admin'` with no `platformScope` matches any `zoneId`. A query key that is not one of the three is `400`.

- [ ] **Step 2: Run the shared spec and** `pnpm --filter @doqto/api exec jest src/console-auth/team.service.spec.ts --watchman=false` — FAIL
- [ ] **Step 3: Implement** the query parse on `GET /platform/team` and the three filters. Do not write `lastLoginAt` in this task.
- [ ] **Step 4: Re-run and both** `tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: filter the admin team by role, zone and permission`

### Task 4: Matrix tab (TM-05 console)

**Files:**
- Modify: `apps/console/src/components/admin/team.tsx`, `team.test.tsx`
- Modify: `apps/console/src/lib/admin-api.ts`
- Modify: `apps/console/src/i18n/admin/en.ts`, `hi.ts`

**Interfaces:**
- Consumes: `GET /platform/team?role&zoneId&permission` and `lastLoginAt`.
- Produces: a second tab that only reads. It has no invite, edit, resend, cancel, or disable controls.

Copy:

- `team.matrix`: `Who can do what` / `कौन क्या कर सकता है`
- `team.filterRole`: `Role` / `भूमिका`
- `team.filterZone`: `Zone` / `क्षेत्र`
- `team.filterPermission`: `Permission` / `अनुमति`
- `team.lastSignIn`: `Last sign-in` / `आखिरी साइन-इन`
- `team.never`: `Never` / `कभी नहीं`
- `team.allAreas`: `All areas` / `सभी क्षेत्र`

- [ ] **Step 1: Write the failing test.** Opening the matrix tab requests `permission=payments.read` after that permission is chosen, shows the finance name, `team.lastSignIn`, and the ISO time. `lastLoginAt: null` shows `team.never`. A suspended member returned by the unfiltered list is not shown on this tab. The tab has no button named with `team.disable`.
- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/components/admin/team.test.tsx src/i18n/admin-messages.test.ts` — FAIL
- [ ] **Step 3: Implement.** Role options are `PLATFORM_ROLES`. Zone options come from `listZones`. Permission options are `PLATFORM_PERMISSIONS`. Scope `all` renders `team.allAreas`. Changing a filter refetches. The members tab is unchanged.
- [ ] **Step 4: Re-run and** `pnpm --filter @doqto/console exec tsc --noEmit` — PASS
- [ ] **Step 5: Mark TM-05 `Built`** in `docs/plans/admin-team-roles-and-stories.html`.
- [ ] **Step 6: Commit** only if asked: `feat: show who holds each admin permission`

### Task 5: A permission on every platform route (TM-06 API)

**Files:**
- Modify: the controllers named in the permission table. Method bodies stay.
- Create: `apps/api/src/console-auth/platform-routes.spec.ts`
- Test: `apps/api/src/console-auth/platform-auth.guard.spec.ts` still passes

**Interfaces:**
- Consumes: `RequirePlatformPermission`, `AnyPlatformRole`, `PlatformAuthGuard`.
- Produces: every routed method on those controllers resolves, through `Reflector.getAllAndOverride`, to the permission in the table.

- [ ] **Step 1: Write the failing test** in `platform-routes.spec.ts`. Import `METHOD_METADATA` from `@nestjs/common/constants`. For each controller class in the table, every prototype method that has `METHOD_METADATA` is a row. Each row runs `PlatformAuthGuard` the same way `platform-auth.guard.spec.ts` does, with the handler set to that method:

```ts
it.each(rows)('$controller.$method allows $allow and rejects $deny', async (row) => {
  expect((await run(row, row.allow)).ok).toBe(true);
  await expect(run(row, row.deny)).rejects.toMatchObject({
    status: 403,
    message: 'Not allowed for your role',
  });
});
```

`allow` and `deny` come from the table's meaning: support allows `orders.read` and delivery denies it; delivery allows `orders.deliver` and support denies it; verifier allows `providers.read` and finance denies `setCommission`; finance allows `fees.manage`. `me` uses `@AnyPlatformRole`: delivery passes, an account with no roles is 403. A method on a listed controller with neither decorator fails the test. `TeamInvitePublicController` is not in the list.

- [ ] **Step 2: Run** `pnpm --filter @doqto/api exec jest src/console-auth/platform-routes.spec.ts src/console-auth/platform-auth.guard.spec.ts --watchman=false` — FAIL
- [ ] **Step 3: Add the decorators** from the table. Do not change service methods, DTOs, or response bodies. A legacy `admin` still passes every row because the guard maps it to `super_admin`.
- [ ] **Step 4: Re-run and** `pnpm --filter @doqto/api exec tsc --noEmit` — PASS
- [ ] **Step 5: Commit** only if asked: `feat: require one permission on every platform route`

### Task 6: Sidebar and "Not allowed" (TM-06 console)

**Files:**
- Modify: `apps/console/src/lib/admin-config.ts`, `admin-config.test.ts`
- Modify: `apps/console/src/components/shell/admin-chrome.tsx`, `admin-chrome.test.tsx`
- Modify: `apps/console/src/i18n/admin/en.ts`, `hi.ts`

**Interfaces:**
- Consumes: `platformPermissionsFor` from `@doqto/shared`, and `platformRoles` on the console account from phase-2 Task 1.
- Produces: `areaForPath(pathname: string): AreaItem | undefined` and `canOpenArea(item: AreaItem, roles: readonly string[]): boolean`.

`common.notAllowed` is `Not allowed` / `अनुमति नहीं है`.

- [ ] **Step 1: Write the failing tests**

```ts
expect(areaForPath('/admin')?.key).toBe('dashboard');
expect(areaForPath('/admin/pharmacy-orders/abc')?.key).toBe('pharmacyOrders');
expect(areaForPath('/admin/payments')?.key).toBe('payments');
expect(canOpenArea(payments, ['verifier'])).toBe(false);
expect(canOpenArea(payments, ['finance'])).toBe(true);
```

In `admin-chrome.test.tsx`, make the pathname mock a variable. Account `platformRoles: ['verifier']` on `/admin/payments`: the text is `common.notAllowed`, `the screen` is absent, and no link href is `/admin/payments`. The same account on `/admin` still shows `the screen` and a link to `/admin/requests`. Account `platformRoles: ['delivery']` on `/admin` shows `common.notAllowed` and no `/admin/...` link. Do not call `replace` for a team role.

- [ ] **Step 2: Run** `pnpm --filter @doqto/console exec vitest run src/lib/admin-config.test.ts src/components/shell/admin-chrome.test.tsx src/i18n/admin-messages.test.ts` — FAIL
- [ ] **Step 3: Implement.** Put `permission` on each `AreaItem`, including `team` if that item exists. Filter nav groups with `canOpenArea`. Drop a group whose items are all hidden. When `areaForPath` is missing or `canOpenArea` is false, render `common.notAllowed` instead of `children`. While `getMe` is loading, keep the existing loading line. Keep the phase-2 rule that sends an account with no team role to `/services`.
- [ ] **Step 4: Re-run and** `pnpm --filter @doqto/console exec tsc --noEmit` — PASS
- [ ] **Step 5: Mark TM-06 `Built`** in `docs/plans/admin-team-roles-and-stories.html`. The note says each platform route in the table has an allow and a deny in `platform-routes.spec.ts`, and a direct URL the role cannot open shows "Not allowed".
- [ ] **Step 6: Commit** only if asked: `feat: hide admin pages a role cannot open`

## Self-review

- Spec coverage: TM-04's sign-out is the existing guard plus `revokeAll` in Task 1. Open deliveries must be released or re-assigned in Tasks 1 and 2. The account and its name stay. TM-05's role, zone, and permission filters and last sign-in are Tasks 3 and 4. TM-06's allow/deny test, sidebar, and "Not allowed" are Tasks 5 and 6.
- Step scan: each step names the assertion, the command, or the signature. The permission tables are the decisions Task 5 and Task 6 apply.
- Type consistency: `TeamDisableSchema`, `teamMemberDisable`, `OPEN_DELIVERIES`, `lastLoginAt`, `areaForPath`, and `canOpenArea` use the same names in the tasks that consume them.
- Review Focus: the five lines are tested in Tasks 1, 3, 5, and 6.
- Proportion: controller methods are named, not rewritten.

## Suggested order

Task 1, then 2. Task 3, then 4. Task 5, then 6. Tasks 5 and 6 do not use the disable API. They still wait until the phase-2 team controller exists, so its manage methods are in the route test, and until `AdminChrome` already lets every team role into `/admin`.
