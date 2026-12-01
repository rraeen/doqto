# Phase 2 remaining: roles and team

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish Phase 2 so a super admin can offboard people, every `/platform` route checks one permission, and verifier, moderator, support, finance, and analyst can use only the pages their role allows.

**Architecture:** Do not rebuild the request, review, order, dispute, or settlement screens. TM-01 through TM-03 already store roles and invites. The next work puts one permission on each existing route, then closes the acceptance gaps those roles still miss. Scope still does not filter lists. That is Phase 3.

**Tech Stack:** NestJS + Mongoose + Jest (`apps/api`), Zod (`packages/shared`), Next.js console + Vitest (`apps/console`).

**Spec:** `docs/plans/admin-team-roles-and-stories.html` (Phase 2 stories only).

**Already done:** TM-01, TM-02, TM-03 (`docs/superpowers/plans/2026-11-29-admin-team-phase-2-start.md`).

**Already planned in detail, not built:** TM-04, TM-05, TM-06 (`docs/superpowers/plans/2026-11-29-admin-team-phase-2-finish.md`). Implement that file as written. Do not replan those three stories here.

## Global Constraints

- Server decides. One permission per `/platform` route. Hiding a nav item is not the check.
- A route the role cannot open returns `403` with message `Not allowed for your role`. The console stays on the URL and shows "Not allowed".
- Out-of-scope records are Phase 3. Do not add zone filters in this phase.
- Legacy `platformRole: 'admin'` stays and means `super_admin`. Do not rewrite accounts.
- Do not add a role or a permission. The 8 roles and 22 permissions stay.
- Do not add a library.
- English and Hindi for every new string.
- Commit only when the user asks.

## Order

Build in this order. A later slice assumes the earlier slice's routes already reject the wrong role.

| Order | Stories | Why this is next | Plan |
| --- | --- | --- | --- |
| 1 | TM-04, TM-05, TM-06 | Invited people still cannot open admin pages. Undecorated routes allow only super admin. Offboarding and the matrix sit on the Team page that already exists. | `2026-11-29-admin-team-phase-2-finish.md` |
| 2 | VF-01, VF-02 | Verifier is the first non-admin job. The request and profile-change screens exist. Close the two acceptance gaps, then a verifier can work. | Tasks 1–2 below |
| 3 | MD-01 | Review queue exists, including a fixed reason list. Confirm the audit line and stop. | Task 3 below |
| 4 | SP-03, SP-04 | Cancel, refund, and dispute resolve exist. Add the age highlight. Do this before the new support read model so support can already close stuck orders. | Task 4 below |
| 5 | FN-02, then FN-03 | Settlements exist. Strip patient fields before anyone with finance can open them. Fee edits are Should, and they need the same audit shape. | Tasks 5–6 below |
| 6 | SP-02 | New behaviour: masked phone, a logged Show, timeline with handover. Depends on `orders.read` and `pii.phone` from slice 1. | Task 7 below |
| 7 | AN-01 | Should. New totals endpoint. Do it last so `reports.totals` is already on the dashboard route and the page cannot link to an order. | Task 8 below |

Do not start Phase 3 (ZN-*) or Phase 4 (DP-*, DL-04 and later) in this plan.

## Review Focus

- A verifier token on `GET /platform/pharmacy-orders` is `403`, and a support token on `GET /platform/applications` is `403` (slice 1, TM-06).
- Deleting an application that is not `rejected` does not delete the unit (Task 1).
- A finance settlement payload has no `address`, `phone`, or `items` (Task 5).
- `reveal=phone` without `pii.phone` does not write a view-log row and does not return the full number (Task 7).
- The analyst totals JSON contains no patient name and no order id (Task 8).

---

### Slice 1: Team finish

- [ ] **Implement** `docs/superpowers/plans/2026-11-29-admin-team-phase-2-finish.md` task by task (TM-04, then TM-05, then TM-06).

Inside that file the order is already fixed: disable, then the matrix, then the permission decorator on every platform controller and the sidebar. Do not swap TM-06 ahead of TM-04. Disable is a small Team-page change and the permission pass touches every controller; landing disable first keeps that pass from mixing with offboarding.

Done when: a second super admin can disable a delivery account only after open `out_for_delivery` orders are reassigned or released; the matrix filters by permission; a verifier gets `403` on pharmacy orders and sees only Requests, profile changes, and provider lists.

---

### Task 1: Verifier decides requests (VF-01)

**Files:**
- Modify: `apps/api/src/console-auth/platform-applications.service.ts` (`decide`, `remove`)
- Test: the existing platform-applications spec

**Interfaces:**
- Consumes: `applications.decide` from slice 1.
- Produces: reject still requires a reason of at least 5 characters. `remove` succeeds only when status is `rejected` and nothing still references the unit. Otherwise the unit is unchanged.

- [ ] **Step 1: Write the failing test**

Reject with a 4-character reason is refused. Delete of a `submitted` application is refused. Delete of a `rejected` application with no dependent shop or orders returns `{ deleted: true }`.

- [ ] **Step 2: Run the applications spec** — confirm the new cases fail.
- [ ] **Step 3: Implement only the missing check.** The decision flow and the 5-character reject rule stay if they already pass. Do not redesign the request page.
- [ ] **Step 4: Re-run the spec and** `pnpm --filter @doqto/api exec tsc --noEmit`.

### Task 2: Profile changes (VF-02)

**Files:**
- Read: `PlatformProfileChangesController` and the profile-changes console page.
- Modify only the gap: approve writes the change onto the live provider; reject stores the reason and the owner can see it.
- Test: the existing profile-changes spec.

**Interfaces:**
- Consumes: `profilechanges.decide` from slice 1.
- The request page already links to this queue with a count. Do not rebuild that link.

- [ ] **Step 1: Test** approve changes the live field and reject leaves the live field as it was and stores the reason.
- [ ] **Step 2: Run** — if both already pass, record that and stop. Do not add a second queue.
- [ ] **Step 3: Implement** only a failing line.
- [ ] **Step 4: Re-run.**

### Task 3: Review queue (MD-01)

**Files:**
- Read: `apps/api/src/console-auth/platform-reviews.service.ts`, `apps/console/src/components/admin/reviews-queue.tsx`
- Test: `reviews-queue.test.tsx` and the platform-reviews spec

**Interfaces:**
- Consumes: `reviews.moderate` from slice 1.
- Rejection reason is one of the existing fixed list, plus an optional note. Each decision already writes an audit row (`after.reason`). Do not invent a new reason enum if the list is already enforced.

- [ ] **Step 1: Test** a reason outside the list is `400`, and approve writes an audit row.
- [ ] **Step 2: Run** — if it passes, stop.
- [ ] **Step 3: Implement** only the failing assertion.
- [ ] **Step 4: Re-run.**

### Task 4: Support cancel and disputes (SP-03, SP-04)

**Files:**
- Read: pharmacy order cancel and `PharmacyAdminDisputesController`.
- Modify: the dispute list row when `createdAt` is older than 24 hours.
- Test: the disputes console test and the cancel service spec.

**Interfaces:**
- Consumes: `orders.cancel` and `disputes.resolve` from slice 1.
- Cancel still requires a reason. Refund and stock restore run once. A second cancel of the same order does not refund again.
- Resolve saves the reason and notifies the patient. Do not add a new notification channel if one already exists.

- [ ] **Step 1: Test** a second cancel does not refund twice, and a dispute older than 24 hours is marked on the list item.
- [ ] **Step 2: Run** — FAIL on the age mark if it is missing.
- [ ] **Step 3: Implement** the highlight only. Leave cancel and resolve behaviour if the tests already pass.
- [ ] **Step 4: Re-run.**

### Task 5: Finance sees money, not patients (FN-02)

**Files:**
- Modify: the settlement presenter used by `PharmacyAdminSettlementsController`.
- Test: `pharmacy-settlements` service spec.

**Interfaces:**
- Consumes: `settlements.manage` from slice 1. Finance does not have `orders.read`, `pii.phone`, or `pii.address`.
- Produces: settlement rows with shop, amounts, and order numbers. Keys `address`, `phone`, and `items` are absent.

- [ ] **Step 1: Test** a caller with only finance permissions receives no `address`, `phone`, or `items`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** by omitting those fields in the presenter. Do not change how a settlement amount is calculated.
- [ ] **Step 4: Re-run.**

### Task 6: Fee and commission edits (FN-03)

**Files:**
- Modify: `PharmacyDeliveryFeeController` set, and `PharmacyAdminController.setCommission`.
- Test: the delivery-fee spec and the commission spec.

**Interfaces:**
- Consumes: `fees.manage` from slice 1.
- Body includes `reason` of at least 5 characters. Missing reason is `400`.
- Audit row stores before and after. Orders already charged keep the fee stored on the order.

- [ ] **Step 1: Test** a fee change without `reason` is refused, and an existing order's stored fee is unchanged after the rule changes.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the reason check and the audit fields. Do not recompute past orders.
- [ ] **Step 4: Re-run.**

### Task 7: Support order search (SP-02)

**Files:**
- Modify: `apps/api/src/pharmacy/pharmacy-admin-order-presenters.ts` and the order GET.
- Create: `apps/api/src/console-auth/admin-view-log.schema.ts` with `{ accountId, orderId, field: 'phone' | 'address', at }`.
- Modify: the console pharmacy order detail.
- Test: the presenter spec.

**Interfaces:**
- Consumes: `orders.read`, `pii.phone`, `pii.address`.
- Default phone is masked. `?reveal=phone` returns the full phone and inserts one view-log row only when the caller has `pii.phone`. Same for `address`.
- A caller without `pii.phone` who sends `reveal=phone` gets the masked value and no log row.
- Timeline includes status, time, actor, and handover (`deliveredTo`) from DL-02.
- Search by order number or phone uses the existing order list. Scope limiting is Phase 3 (ZN-06). Do not add it here.

- [ ] **Step 1: Test** masked phone by default, one log row on reveal, and no log row when the caller lacks `pii.phone`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the mask, the reveal query, and the log insert.
- [ ] **Step 4: Re-run.**

### Task 8: Analyst totals (AN-01)

**Files:**
- Create: `apps/api/src/console-auth/platform-reports.controller.ts` — `GET /platform/reports/totals`
- Create: the console page the dashboard nav already points at for `reports.totals`.
- Test: a service spec for the DTO.

**Interfaces:**
- Consumes: `reports.totals` from slice 1.
- Response rows are totals by day: order count, revenue, average delivery minutes, average approval minutes. No names, phones, addresses, or order ids.
- The page has no link whose href contains an order id.
- Grouping by zone is AN-02 (Phase 3). This task does not add a zone comparison.

- [ ] **Step 1: Test** the JSON has no patient name and no order id when the source orders contain both.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the aggregate and a totals page with no order links.
- [ ] **Step 4: Re-run.**

## Phase 2 is done when

- TM-04, TM-05, and TM-06 match `2026-11-29-admin-team-phase-2-finish.md`.
- A verifier can decide requests and profile changes and cannot open orders or payments.
- A moderator can decide reviews and cannot open orders.
- Support can search an order, cancel once, and resolve a dispute. Phone stays masked until Show.
- Finance can settle and edit fees, and the payload has no patient address, phone, or items.
- An analyst sees totals only.
- No zone filter has been added.
