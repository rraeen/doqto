# Admin team, roles and delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Doqto admin sees only the work their role and area allow, a super admin can invite and remove people, and a delivery person works from one phone page.

**Architecture:** Keep the existing `PlatformAuthGuard`. Every `/platform/*` route names one permission from `packages/shared/src/platform-roles.ts`. Scope is applied inside the database query, and a record outside that scope is `404`, never `403`. Existing admin screens stay; this plan adds the Team page, scope, and the delivery person's own page. It does not rebuild pharmacy orders, reviews, settlements or zones.

**Tech Stack:** NestJS + Mongoose + Jest (`apps/api`), Zod contract (`packages/shared`), Next.js console (`apps/console`), patient order page (`apps/web`).

**Spec:** `docs/plans/admin-team-roles-and-stories.html` and `docs/plans/admin-team-roles-and-delivery-plan.md`.

## Global Constraints

- Server decides. Hiding a nav item is not the check. One permission per route, from `PLATFORM_PERMISSIONS`.
- Out of scope answers `404` with the same body as a missing id. `403` means "you have no permission for this kind of route".
- Legacy `platformRole: 'admin'` stays and means `super_admin` (`normalizePlatformRoles`). No rewrite of existing accounts.
- A person may hold several roles. Access is the union (`platformPermissionsFor`).
- Super admin scope is always everything and cannot be narrowed. The last super admin cannot be removed or disabled.
- Scope `all` ignores lists. Scope `scoped` is the union of `zoneIds` and `shopUnitIds`. Both lists empty means the person sees nothing and the Team page flags them.
- A zone is a name, a city and a list of PIN codes. A PIN belongs to one zone. This is already how `ZonesService` works.
- Assignment is the default. Claiming is a setting, default off (story DP-04).
- Patient handover copy is the received-by name only. Relation is shown only when it is `neighbour` or `security`. The note is never shown to the patient.
- Delivery staff see phone and full address only while the order is assigned to them, and for 2 hours after `deliveredAt`. The 2 hours is a setting.
- Reviews and applications are scoped by the provider's PIN, else city, matched to a zone. There is no separate list of clinics.
- Authenticator codes are Phase 5. Do not block invites on them.
- Money writes (fee, commission, settlement, cash deposit) require a reason and an audit row with before and after.
- Phone numbers are rejected in handover text (`noPhoneText` in DL-01). Medicine names are not rejected. Do not put medicine names, delivery codes or full phones in notifications.
- English and Hindi strings for every new screen (`apps/console/src/i18n/admin`, `apps/web/src/i18n/messages`).
- Do not add a library. TOTP in Phase 5 uses Node `crypto` only.
- Each task ends with the touched package's tests and `pnpm --filter <pkg> exec tsc --noEmit` clean.

## Calls on the open decisions

These were unset in the stories. They are the calls this plan builds. Change them before Task 1 if they are wrong.

| Decision | Call |
| --- | --- |
| Assign or claim | Dispatcher assigns. Claim stays off until a super admin turns the setting on. |
| Zone size | PIN-code list. Already built. |
| Several roles | Yes. Already built in TM-01. |
| Authenticator from day one | No. Phase 5. Existing `admin` accounts are the first super admins. |
| Patient sees who received it | Yes, name only (DL-03). |
| Review and request scope | Provider PIN, else city, matched to a zone. |
| How long a rider keeps the phone and address | 2 hours after delivery, then area and PIN only. |

## Already built — do not rebuild

- **DL-01.** `orders.deliveredTo` is stored on deliver and returned by `pharmacy-admin-order-presenters.ts`. OTP still required. Phone numbers are rejected. Medicine names are not.
- **TM-01, TM-02 and TM-03** are implemented by `docs/superpowers/plans/2026-11-29-admin-team-phase-2-start.md`. Routes without `@RequirePlatformPermission` still allow only `super_admin` (and legacy `admin`). Per-route permissions remain Task 8. Do not treat Phase 2 as finished.
- **ZN-01 is partial.** Create, edit, delete zones. A PIN cannot sit in two zones. Delete is refused while shops use those PINs. Still missing: people count, open-order count, and naming people in the delete message (Task 14). Phase 3 is not done.

## Permission on each existing route

Task 8 puts these on the controllers. A route not in this table is a bug in that task.

| Route | Permission |
| --- | --- |
| `GET /platform/me` | any role (`@AnyPlatformRole`, already) |
| `GET/POST/PUT/DELETE /platform/zones` | `zones.manage` |
| `GET /platform/applications`, `GET :id` | `applications.read` |
| `POST :id/decision`, `DELETE :id` | `applications.decide` |
| `GET/POST /platform/profile-changes` | `profilechanges.decide` |
| `GET/POST /platform/reviews` | `reviews.moderate` |
| `GET /platform/pharmacies`, `GET :id` | `providers.read` |
| suspend and product take-down | `providers.suspend` |
| `GET /platform/pharmacy-orders`, `GET :id` | `orders.read` |
| `POST :id/out-for-delivery`, `POST :id/deliver` | `orders.deliver` |
| `POST :id/cancel` | `orders.cancel` |
| `POST :id/unlock-otp` | `orders.cancel` |
| `GET/POST /platform/pharmacy-disputes` | `disputes.resolve` |
| settlements, mark paid | `settlements.manage` |
| cash list and deposit | `cash.manage` |
| delivery fee slabs | `fees.manage` |
| `GET /platform/team`, invites, role edits | `team.manage` |
| `GET /platform/reports/totals` | `reports.totals` |

`orders.read` does not include medicine names or a full phone. Those fields are added only when the caller also has `pii.phone` or `pii.address`, and showing them is a separate call that writes `adminViewLog` (Task 11 starts the log; Task 20 makes it browsable).

## Review Focus

- A verifier with a valid id for another zone's application gets `404`, not the application and not `403` (Task 16).
- Removing the only super admin, or their last `super_admin` role, is refused and the account is unchanged (Task 6).
- A finance token's order and settlement payloads contain no address, phone or medicine name (Task 12).
- Re-assigning an order makes the previous rider's next read of that order `404` immediately (Task 23).
- Two delivery people claiming one order: one `200`, the other `409` with code `ALREADY_TAKEN` (Task 24).
- An invite token works once. The second accept is `410` (Task 4).

---

### Task 1: Show handover to support (DL-02)

**Files:**
- Modify: `apps/api/src/pharmacy/pharmacy-admin-orders.service.ts` (deliver already writes `deliveredTo`; also write the audit `after.deliveredTo`)
- Modify: `apps/console/src/components/admin/pharmacy-delivery-detail.tsx` (delivered step shows received by, relation, note, time, rider first name)
- Test: `apps/api/src/pharmacy/pharmacy-admin-orders.service.spec.ts`
- Test: `apps/console/src/components/admin/pharmacy-delivery.test.tsx`

**Interfaces:**
- Consumes: `deliveredTo: { receivedBy?: string; relation?: 'patient' | 'family' | 'neighbour' | 'security' | 'other'; note?: string } | null` already on the admin order.
- Produces: audit entry `action: 'pharmacy.order.deliver'` includes `after.deliveredTo` when set.

- [x] **Step 1: Write the failing test**

```ts
it('records handover on the delivery audit entry (DL-02)', async () => {
  const done = await deliver(orderId, { otp, deliveredTo: { receivedBy: 'Ramesh', relation: 'neighbour' } });
  expect(done.deliveredTo).toEqual({ receivedBy: 'Ramesh', relation: 'neighbour' });
  expect(audit.after.deliveredTo).toEqual({ receivedBy: 'Ramesh', relation: 'neighbour' });
});
```

- [x] **Step 2: Run** `pnpm --filter @doqto/api exec jest src/pharmacy/pharmacy-admin-orders.service.spec.ts -t DL-02` — FAIL
- [x] **Step 3: Implement** the audit field, and render the three handover lines on the delivered step of the order detail.
- [x] **Step 4: Run the API spec and** `pnpm --filter @doqto/console exec vitest run src/components/admin/pharmacy-delivery.test.tsx` — PASS
- [ ] **Step 5: Commit** `feat: show delivery handover on the order` (not committed: this branch already has a large uncommitted set)

### Task 2: Patient sees who received it (DL-03)

**Files:**
- Modify: the patient pharmacy order presenter (the one that builds `GET` order detail for the patient; do not add `note`)
- Modify: `apps/web/src/app/(patient)/pharmacy/orders/[id]/page.tsx` and its order panel
- Test: the patient order presenter spec, plus `apps/web/src/components/pharmacy/order-panels.test.tsx`

**Interfaces:**
- Consumes: `deliveredTo` from Task 1.
- Produces: patient field `receivedBy: string | null`. Relation is included only for `neighbour` and `security`, as `receivedByRelation`. `note` is absent from the patient schema.

- [x] **Step 1: Write the failing test**

```ts
expect(patientView(withHandover).receivedBy).toBe('Ramesh');
expect(patientView(withHandover).receivedByRelation).toBe('neighbour');
expect(patientView(withHandover)).not.toHaveProperty('note');
expect(patientView(emptyHandover).receivedBy).toBeNull();
```

- [x] **Step 2: Run the presenter spec** — FAIL
- [x] **Step 3: Implement** the patient presenter and the line "Delivered, received by {name}". Hide the line when `receivedBy` is null.
- [x] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: tell the patient who received the order` (not committed: same reason as Task 1)

### Task 3: Team contract

> Superseded for implementation by `docs/superpowers/plans/2026-11-29-admin-team-phase-2-start.md` (TM-01 close, TM-02, TM-03). Do not implement Tasks 3–6 from this file.

**Files:**
- Modify: `packages/shared/src/platform-roles.ts`, `packages/shared/src/endpoints.ts`, `packages/shared/CONTRACT.md`
- Test: `packages/shared/src/platform-roles.spec.ts`

**Interfaces:**
- Produces:

```ts
export const PlatformScopeSchema = z.object({
  mode: z.enum(['all', 'scoped']),
  zoneIds: z.array(z.string()).max(50).default([]),
  shopUnitIds: z.array(z.string()).max(100).default([]),
});
export const INVITE_TTL_DAYS = 7;
export const PLATFORM_RUN_MAX_DEFAULT = 8;
export const DELIVERY_PII_WINDOW_HOURS = 2;
```

`ENDPOINTS.platform.team`, `.teamMember(id)`, `.teamInvites`, `.teamInvite(id)`, `.teamInviteAccept`, `.reportsTotals`.

- [ ] **Step 1: Write the failing test** that a `scoped` scope with both a zone id and a shop id parses, and `mode: 'shops'` does not.
- [ ] **Step 2: Run** `pnpm --filter @doqto/shared exec vitest run src/platform-roles.spec.ts` — FAIL
- [ ] **Step 3: Implement** the schema and endpoints. Export them from the package index if the package requires it.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: add the admin team contract`

### Task 4: Invite a team member (TM-02)

**Files:**
- Create: `apps/api/src/console-auth/team-invite.schema.ts`, `team.service.ts`, `team.controller.ts`
- Modify: `apps/api/src/console-auth/account.schema.ts` (`platformRoles`, `platformScope`), `console-auth.module.ts`
- Test: `apps/api/src/console-auth/team.service.spec.ts`

**Interfaces:**
- Consumes: `PlatformScopeSchema`, `INVITE_TTL_DAYS`, `RequirePlatformPermission('team.manage')`.
- Produces: `TeamService.invite({ identifier, roles, scope, createdBy })`, `accept({ token, password, name })`, `cancel(id)`, `resend(id)`. Token stored as `tokenHash` only. Identifier is email or E.164 phone.

- [ ] **Step 1: Write the failing tests**

```ts
it('accepts an invite once and then returns 410', async () => { /* first accept 200, second 410 */ });
it('rejects an invite older than 7 days', async () => { /* 410 */ });
it('refuses a verifier invite with mode all from a non-super-admin', async () => { /* 403 */ });
```

- [ ] **Step 2: Run the new spec** — FAIL
- [ ] **Step 3: Implement.** Invite creates no password. Accept creates or attaches the account, sets `platformRoles` and `platformScope`, marks the invite used. Resend rotates the hash and the expiry. Cancel sets `cancelledAt`.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: invite an admin team member`

### Task 5: Team page (TM-02 console)

**Files:**
- Create: `apps/console/src/app/(app)/admin/team/page.tsx`, `apps/console/src/components/admin/team.tsx`, `team.test.tsx`
- Modify: `apps/console/src/lib/admin-config.ts` (Team item, permission `team.manage`), `apps/console/src/i18n/admin/en.ts`, `hi.ts`

**Interfaces:**
- Consumes: `ENDPOINTS.platform.team` and invites from Task 4.
- Produces: a page a super admin can open: list, invite form (identifier, roles, scope), resend, cancel.

- [ ] **Step 1: Write a component test** that submitting email `a@doqto.test`, role `verifier`, scope `{ mode: 'scoped', zoneIds: ['z1'], shopUnitIds: [] }` calls the invite endpoint and shows "Invite sent. It expires in 7 days."
- [ ] **Step 2: Run vitest** — FAIL
- [ ] **Step 3: Implement** the page. Copy the form patterns in `apps/console/src/components/admin/zones.tsx`.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: add the admin team page`

### Task 6: Change role and scope (TM-03)

**Files:**
- Modify: `apps/api/src/console-auth/team.service.ts`, `team.controller.ts`, `apps/console/src/components/admin/team.tsx`
- Test: `team.service.spec.ts`

**Interfaces:**
- Produces: `TeamService.update(actor, id, { roles, scope })`. Writes audit `team.member.update` with `before` and `after`. Takes effect on the next request because the guard reads the account from the database.

- [ ] **Step 1: Write the failing test**

```ts
it('refuses to remove the last super admin', async () => {
  await expect(team.update(actor, onlyAdminId, { roles: ['verifier'], scope: all })).rejects.toMatchObject({ code: 'LAST_SUPER_ADMIN' });
});
```

- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** the update, the last-super-admin check, and the edit form.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: edit an admin member's role and scope`

### Task 7: Disable and offboard (TM-04)

> Superseded by `docs/superpowers/plans/2026-11-29-admin-team-phase-2-finish.md`. Do not implement this task from this file.

**Files:**
- Modify: `team.service.ts`, `team.controller.ts`, `team.tsx`
- Test: `team.service.spec.ts`

**Interfaces:**
- Produces: `TeamService.disable(actor, id, { reassignTo?: string })`. If `orders.assignedTo == id` and status is not delivered or cancelled, and `reassignTo` is missing, throw `OPEN_DELIVERIES` and return the order ids. Until Task 22 those orders do not exist, so disable succeeds. Disabled status is already rejected by `PlatformAuthGuard` (`account.status !== 'active'`). Do not delete the account.

- [ ] **Step 1: Test** that a second active super admin can be disabled, the last one cannot, and a member with an open `assignedTo` order cannot be disabled without `reassignTo`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Past audit rows keep the stored name; do not blank `account.name`.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: disable an admin team member`

### Task 8: Permission on every admin route (TM-06)

> Superseded by `docs/superpowers/plans/2026-11-29-admin-team-phase-2-finish.md`. Do not implement this task from this file.

**Files:**
- Modify: every controller in the permission table above (`platform.controller.ts`, `zones.controller.ts`, pharmacy platform controllers).
- Create: `apps/api/src/console-auth/platform-routes.e2e-spec.ts` or a Jest unit test that reads controller metadata via `Reflector` if e2e is too heavy. Prefer a metadata test so it does not need Mongo.
- Modify: `apps/console/src/lib/admin-config.ts` add `permission: PlatformPermission` on each `AreaItem`.
- Modify: the admin nav component that maps `groups` (find the caller of `areas`) so it hides items the `GET /platform/me` permissions do not include.
- Create: `apps/console/src/app/(app)/admin/not-allowed/page.tsx` with the text "Not allowed".

**Interfaces:**
- Consumes: `RequirePlatformPermission` from `platform-permission.ts`.
- Produces: a nav that reads `permissions` from `/platform/me`. A direct URL the role cannot open renders "Not allowed", not a blank planned screen.

- [ ] **Step 1: Write a test** that a verifier is allowed `applications.decide` metadata and a delivery role is not, for each row of the permission table. One `it.each` over the table.
- [ ] **Step 2: Run** — FAIL on undecorated controllers.
- [ ] **Step 3: Add the decorators.** Do not change service behaviour in this task. Add the nav filter and the not-allowed page. A forbidden API `403` with message `Not allowed for your role` routes the console page to `/admin/not-allowed`.
- [ ] **Step 4: Re-run, plus the existing `platform-auth.guard.spec.ts`** — PASS. Existing admin (normalized to super_admin) still passes every route.
- [ ] **Step 5: Commit** `feat: check a permission on every admin route`

### Task 9: Role homes that already exist (VF-01, VF-02, MD-01, SP-03, SP-04)

These screens are built for the single admin. This task only closes the acceptance gaps. No new pages.

**Files:**
- Modify: `apps/api/src/console-auth/platform.controller.ts` delete-application path (VF-01: delete only when the application is already rejected and nothing references it).
- Modify: `apps/console/src/components/admin/reviews-queue.tsx` so reject uses a fixed reason list plus an optional note (MD-01).
- Modify: pharmacy dispute list to mark rows older than 24 hours (SP-04). The resolve route already exists.
- Test: the existing application and reviews specs.

**Interfaces:**
- Consumes: permissions from Task 8. Verifier already has `applications.decide` and `profilechanges.decide`. Moderator has `reviews.moderate`. Support has `orders.cancel` and `disputes.resolve`.

- [ ] **Step 1: Test** delete of a pending application is `409`, delete of a rejected application with no shop or orders is `200`, and a review reject without a list reason is `422`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** only those gaps. Leave the screens' layout alone.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: close the verifier, moderator and support gaps`

### Task 10: Who can do what (TM-05)

> Superseded by `docs/superpowers/plans/2026-11-29-admin-team-phase-2-finish.md`. Do not implement this task from this file.

**Files:**
- Modify: `team.service.ts` (`list({ role?, zoneId?, permission? })` returns name, roles, scope, lastSignInAt), `team.tsx` (a read-only matrix tab)
- Test: `team.service.spec.ts`

- [ ] **Step 1: Test** filter `permission: 'payments.read'` returns finance and super admin, not a verifier.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** `lastSignInAt` comes from the account field the console auth service already updates on login. If that field is absent, add it on successful console login in the same task.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: show who holds each admin permission`

### Task 11: Support order read model (SP-02)

**Files:**
- Modify: `apps/api/src/pharmacy/pharmacy-admin-order-presenters.ts` and the order GET.
- Create: `apps/api/src/console-auth/admin-view-log.schema.ts` `{ accountId, orderId, field: 'phone' | 'address', at }`
- Modify: the pharmacy order detail console component.
- Test: presenter spec.

**Interfaces:**
- Produces: `phone` is masked (`98••••3210`) unless the query is `?reveal=phone` and the caller has `pii.phone`. That call inserts one `adminViewLog` row. Address stays area + PIN unless `?reveal=address` and `pii.address`. Timeline includes handover from Task 1.

- [ ] **Step 1: Test** a support caller gets a masked phone, and `reveal=phone` writes exactly one view-log row and returns the full phone.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: mask patient phone until support asks to see it`

### Task 12: Finance sees money, not patients (FN-02, FN-03)

**Files:**
- Modify: settlement and cash presenters so a caller whose permissions lack `pii.address` and `orders.read` gets amounts, order numbers and shop names only.
- Modify: `pharmacy-delivery-fee.controller.ts` update body to require `reason` (min 5) and audit before/after.
- Test: `pharmacy-settlements.service.spec.ts`, delivery-fee spec.

- [ ] **Step 1: Test** a finance-shaped permission set (`payments.read`, `settlements.manage`, `cash.manage`, `fees.manage`, `reports.totals`, `audit.read`) receives no `address`, `phone` or `items` keys, and a fee change without `reason` is `422`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Past orders keep the fee already stored on the order. Do not recompute them.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: keep patient details off the finance screens`

### Task 13: Analyst totals (AN-01)

**Files:**
- Create: `apps/api/src/console-auth/platform-reports.controller.ts` `GET /platform/reports/totals?from&to`
- Create: `apps/console/src/app/(app)/admin/totals/page.tsx`
- Test: a service spec that the DTO has only counts and sums.

**Interfaces:**
- Produces: `{ day, zoneId, orders, revenuePaise, avgDeliveryMinutes, avgApprovalMinutes }[]`. No names, phones, addresses, or order ids. The page has no link to an order.

- [ ] **Step 1: Test** the DTO keys are exactly those five, and a planted patient name in the source orders does not appear in the JSON.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** the aggregate and the page. Analyst nav shows only this page (Task 8 permission `reports.totals`).
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: add a totals-only admin dashboard`

### Task 14: Finish zone counts and link shops (ZN-01 gap, ZN-02)

**Files:**
- Modify: `apps/api/src/zones/zones.service.ts` `present()` to add `peopleCount` and `openOrderCount`.
- Modify: pharmacy shop create/update to set `zoneId` from the shop PIN. Super admin may override `zoneId`.
- Modify: `apps/console/src/components/admin/zones.tsx` to show the three counts and shops with no zone.
- Test: `apps/api/src/zones/zones.service.spec.ts`

**Interfaces:**
- Produces: `Zone.peopleCount`, `Zone.openOrderCount`, `PharmacyShop.zoneId | null`. A shop whose PIN matches no zone has `zoneId: null` and is listed as "No zone". Only super admin sees that list (the zones route is already `zones.manage`, which only super admin has).

- [ ] **Step 1: Test** PIN `243001` joins the zone that owns it, an unknown PIN stores `zoneId: null`, and delete is still refused when shops use the zone.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: attach shops to zones`

### Task 15: Scope helper

**Files:**
- Create: `apps/api/src/console-auth/platform-scope.ts`
- Test: `apps/api/src/console-auth/platform-scope.spec.ts`

**Interfaces:**
- Consumes: `platformScope` on the account. The guard loads it onto `PlatformUser.scope`.
- Produces:

```ts
export function scopeFilter(user: PlatformUser, field: { zone?: string; shop?: string }): Record<string, unknown>;
export function inScope(user: PlatformUser, row: { zoneId?: string | null; shopUnitId?: string | null }): boolean;
```

`mode: 'all'` returns `{}`. `scoped` returns `{ $or: [...] }` over the zone and shop fields that were passed. Empty scoped returns `{ _id: null }` so the query matches nothing.

- [ ] **Step 1: Test** all, one zone, zone plus extra shop, and empty scoped.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Super admin short-circuits to `{}` even if a scope document exists.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: filter admin queries by zone and shop`

### Task 16: Scope the lists (ZN-04, ZN-05, ZN-06, ZN-08)

**Files:**
- Modify: application list/detail, review list, pharmacy order list/detail, settlement and cash list. Each list spreads `scopeFilter`. Each detail calls `inScope` and throws the same not-found the missing-id path throws.
- Test: one spec per area, same assertion.

- [ ] **Step 1: Test** a verifier scoped to zone A gets `404` for an application whose PIN is in zone B, and the pending count equals zone A only.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** the four areas. Search by order number or phone uses the same filter, so an out-of-scope number returns an empty list. Finance default scope on invite is `{ mode: 'all' }` (Task 5 form). A finance member with shop ids sees only those shops' settlements and cash, including exports.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: limit admin lists to the person's zones`

### Task 17: Zone queue (ZN-07)

**Files:**
- Create: `GET /platform/pharmacy-orders?queue=zone` handled in the existing orders controller, permission `orders.assign`.
- Create: `apps/console/src/app/(app)/admin/dispatch/page.tsx`
- Test: orders service spec.

**Interfaces:**
- Produces: rows `{ orderNumber, shopName, area, pincode, ageMinutes, payMode: 'cash' | 'online' }`, oldest first, scoped. No full phone. `ageMinutes > 30` is `overdue: true`. The page highlights those rows.

- [ ] **Step 1: Test** sort order and `overdue` at 31 minutes.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** the query and the page.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: add the zone delivery queue`

### Task 18: Zone comparison (AN-02, Could)

Skip this task if Phase 3 has to ship without it. It extends Task 13's totals with a second zone column on the same page. Acceptance: orders, revenue, average delivery minutes, average approval minutes per zone. No new endpoint if Task 13 already returns `zoneId`.

- [ ] **Step 1: Test** two zones return two rows.
- [ ] **Step 2–5:** same cycle as Task 13. Commit `feat: compare zones on the totals dashboard`.

### Task 19: Assignment record (needed by Phase 4)

**Files:**
- Modify: `apps/api/src/pharmacy/pharmacy-order.schema.ts`
- Test: schema or service spec.

**Interfaces:**
- Produces on the order:

```ts
assignedTo: ObjectId | null;
assignedAt: Date | null;
assignmentHistory: { at: Date; by: ObjectId; to: ObjectId | null; reason?: string }[];
deliveryFailure: { reason: 'nobody_home' | 'wrong_address' | 'patient_refused' | 'other'; note?: string; at: Date; by: ObjectId } | null;
```

- [ ] **Step 1: Test** a new order has `assignedTo: null` and an empty history.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Add the fields.** Do not backfill old orders beyond the null default.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: store who a delivery is assigned to`

### Task 20: Assign, batch, re-assign (DP-01, DP-02, DP-03)

**Files:**
- Create: methods on `pharmacy-admin-orders.service.ts`: `assign`, `assignMany`, `release`.
- Modify: `apps/console/src/app/(app)/admin/dispatch/page.tsx`
- Test: `pharmacy-admin-orders.service.spec.ts`

**Interfaces:**
- `assign(actor, orderId, deliveryAccountId)` requires `orders.assign`. The target must have role `delivery` and a scope containing the order's zone. Append history `{ by, to, at }`.
- `assignMany(actor, orderIds, deliveryAccountId)` refuses when the ids span two zones (`MIXED_ZONE`) or when `orderIds.length` exceeds the setting `delivery.runMax` (default `PLATFORM_RUN_MAX_DEFAULT` = 8).
- `release(actor, orderId, { to: ObjectId | null, reason })` requires `reason` length ≥ 5. `to: null` returns it to the queue. The previous rider's next read is `404` (Review Focus).

- [ ] **Step 1: Test** a delivery person outside the zone is not in the candidate list, history records the assigner, and release without a reason is `422`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Notify the rider through the existing pharmacy notification service with no medicine name and no phone in the body. Text: "A delivery was assigned to you."
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: assign delivery orders to a rider`

### Task 21: My deliveries (DL-04, DL-05, DL-06, DL-07)

**Files:**
- Create: `apps/console/src/app/(app)/admin/my-deliveries/page.tsx` (one column, buttons at least 56px tall).
- Modify: deliver and out-for-delivery so `orders.deliver` may call them only when `assignedTo` is the caller, unless the caller is super admin.
- Test: service spec and a console component test at 360px width (no horizontal overflow).

**Interfaces:**
- Card: order number, shop name, shop phone, area, PIN, status, cash due. Buttons: Picked up, Navigate (link to maps with the area and PIN, not a new map library), Call patient (`tel:`), Delivered.
- Picked up calls the existing out-for-delivery transition and sets the time. Patient status text becomes "Out for delivery" plus the rider's first name.
- Delivered reuses the existing OTP and cash rules and shows the DL-01 handover fields on the same screen.
- Failed delivery sets `deliveryFailure` and clears `assignedTo` so the order returns to the zone queue. Cash collected does not change.

- [ ] **Step 1: Test** a rider sees only their assigned orders, a cash order rejects a wrong amount, and "nobody home" returns the order to `assignedTo: null`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** the page and the ownership check.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: add the rider delivery page`

### Task 22: Day summary and cash by rider (DL-08, FN-01)

**Files:**
- Modify: `pharmacy-cash.service.ts` so a deposit is against `deliveryAccountId` and a day.
- Modify: my-deliveries page (summary strip) and the existing cash page (per person).
- Test: `pharmacy-cash` spec.

**Interfaces:**
- Produces: `{ deliveredCount, collectedPaise, depositedPaise, differencePaise }` per rider per day. Closing a day with `differencePaise !== 0` requires `note` length ≥ 5. The rider's "still with me" is `collectedPaise - depositedPaise` and becomes 0 when finance records the deposit.

- [ ] **Step 1: Test** a 10000 paise collection and a 10000 deposit leaves 0, and a short deposit without a note is `422`.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: reconcile cash per delivery person`

### Task 23: Claim mode and unlock notice (DP-04, SP-01)

**Files:**
- Modify: platform settings document (or `AppConfig`) with `delivery.claimEnabled: boolean` default `false`.
- Modify: orders service `claim(actor, orderId)` and the existing unlock method.
- Test: orders service spec.

**Interfaces:**
- `claim` uses `findOneAndUpdate` where `assignedTo: null`. The loser gets `409` code `ALREADY_TAKEN`. When the setting is false, claim returns `403`.
- Unlock already exists. Add a notification to `assignedTo`: "Your delivery code was unlocked." No code in the message. Audit already required; assert who and reason.

- [ ] **Step 1: Test** two parallel claims and unlock notification.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: allow optional delivery claims`

### Task 24: Personal-data log browser (SC-02)

**Files:**
- Create: `GET /platform/audit/views?accountId&day` permission `audit.read`.
- Replace the placeholder `apps/console/src/app/(app)/admin/audit/page.tsx` with this list only. Do not build the full audit viewer in this task.
- Test: view-log query spec.

- [ ] **Step 1: Test** filter by person and day returns who, order id, field, time.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Rows come from Task 11's collection.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: list who viewed a patient phone or address`

### Task 25: Short sessions (SC-03)

**Files:**
- Modify: console token issue in `apps/api/src/console-auth` so platform accounts get an idle timeout.
- Test: auth spec.

**Interfaces:**
- Setting `admin.idleMinutes`, default `30`. A platform token whose last request is older than that is `401` with "Your session has expired." Disabling the account is already a `401` on the next request; add a regression test, do not rebuild it.

- [ ] **Step 1: Test** a token idle for 31 minutes is `401`, and 29 minutes still passes.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** by storing `lastPlatformRequestAt` on the account and checking it in `PlatformAuthGuard`. Update the stamp after a successful check.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: expire idle admin sessions`

### Task 26: Rider details expire (SC-04)

**Files:**
- Modify: the my-deliveries presenter.
- Test: presenter spec.

**Interfaces:**
- Uses `DELIVERY_PII_WINDOW_HOURS` (2), overridable by setting `delivery.piiWindowHours`. After `deliveredAt + window`, the card has area and PIN only. Phone and address keys are absent.

- [ ] **Step 1: Test** at 1 hour the phone is present, at 3 hours it is absent, and re-assign hides it immediately (already required by Task 20; assert it here too).
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: hide patient details after delivery`

### Task 27: Authenticator for super admin and finance (SC-01)

**Files:**
- Create: `apps/api/src/console-auth/platform-totp.service.ts` using `crypto` (HMAC-SHA1, 30 second step, 6 digits, window ±1).
- Modify: console login for accounts whose roles include `super_admin` or `finance`.
- Test: `platform-totp.service.spec.ts`

**Interfaces:**
- Setup returns an `otpauth://` URL and 8 recovery codes once. Codes are stored hashed. A second super admin can reset another person's TOTP; that writes audit `team.totp.reset`. Login without a current code is `401` code `TOTP_REQUIRED` after the password succeeds.

- [ ] **Step 1: Test** a known secret and time produce the expected 6 digits, a used recovery code cannot be reused, and a non-super-admin cannot reset.
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement.** Other roles are unchanged.
- [ ] **Step 4: Re-run** — PASS
- [ ] **Step 5: Commit** `feat: require an authenticator for super admin and finance`

### Task 28: Isolation suite (SC-05)

**Files:**
- Create: `apps/api/src/console-auth/platform-isolation.spec.ts`

**Interfaces:**
- Consumes: the permission table in this plan and `scopeFilter`.

- [ ] **Step 1: Write the suite first** (it should already pass if Tasks 8 and 16 did). One `it.each` of role × route → 200 or 403. One test per scoped area: zone A cannot read zone B.
- [ ] **Step 2: Run.** If it fails, fix the route or the query, do not weaken the table.
- [ ] **Step 3: Add a browser note** in `docs/demo/demo-account.md`: one sign-in per role, and a 360px pass on My deliveries. Do not automate Playwright in this task.
- [ ] **Step 4: Re-run the isolation spec** — PASS
- [ ] **Step 5: Commit** `test: lock admin role and zone isolation`

## Suggested order

Ship and stop after each phase. Later phases assume the earlier ones are in.

| Phase | Tasks | Done when |
| --- | --- | --- |
| 1 | 1–2 | Support and the patient can see who received a parcel. |
| 2 | 3–13 | A super admin can invite a verifier who cannot open payments. Existing screens keep working for super admin. |
| 3 | 14–18 | That verifier cannot open another city's request. |
| 4 | 19–23 | A rider can finish a run from the phone page. |
| 5 | 24–28 | Real employees can be given accounts. |

## Self-review

- Spec coverage: DL-01, TM-01 and ZN-01 are already built. DL-02 through SC-05 each have a task. AN-02 is optional (Could). DP-04 is included with default off.
- VF-01, VF-02, MD-01, SP-03, SP-04, FN-02 are existing screens. Tasks 8, 9 and 12 attach permissions and the missing acceptance lines instead of new pages.
- Scope type in the stories says `zones | shops` and also says the two can combine. This plan uses `all | scoped` with both id lists. That is the call in the table above.
- Unlock uses `orders.cancel` because there is no separate unlock permission. Support has it; riders and dispatchers do not.
