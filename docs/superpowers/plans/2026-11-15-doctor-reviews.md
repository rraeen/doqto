# Doctor Reviews: Admin Approval and Doctor Reply Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every patient review waits for admin approval before going public; the patient always sees their own review; the doctor replies once to an approved review from the console's Reviews section.

**Architecture:** Reuse the existing review states (no migration): submit and edit land in `held_for_review`; an admin action moves it to `published` or `hidden` (with a reason). The fraud score stays as a hint. The summary job already counts only `published`. Admin routes live under `platform/reviews` (PlatformAuthGuard, like applications); doctor routes under `console/workspaces/:id/reviews` (ConsoleAuthGuard, owner only, `ws.kind === 'clinic'`, doctor found by `{ unitId }`).

**Tech Stack:** NestJS + Mongoose + Jest e2e (`apps/api`), zod contract (`packages/shared`), Next.js console (`apps/console`) and patient app (`apps/web`), React Query via `apiRequest`.

**Spec:** `docs/superpowers/specs/2026-11-15-doctor-reviews-design.md`

## Global Constraints

- No new review state; no migration (design approach A).
- Reviews and ranking code never import payments (ADR 0008). Doctors can never change a review's visibility or weight.
- Reply: one per review, max 1000 chars, editable 48 hours, published reviews only, owner role only.
- No clinical text (ADR 0007): reply blocks phone numbers and the reviewer's name.
- Every admin decision writes an audit record (`AuditService.record`).
- All user-facing strings in English and Hindi (`apps/console/src/i18n`, `apps/web/src/i18n/messages`).
- Run `pnpm -r typecheck` and the touched package's tests before each commit.

## Review Focus

- Patient edits a published review: it leaves the public list and the rating summary until re-approved (test in Task 2).
- Admin approves an already-decided review (double click): second call returns 409, summary unchanged (Task 3).
- Doctor replies to a review of another doctor, or to a not-yet-approved review: 404 / 409 (Task 4).
- Reply containing a phone number or the reviewer's first name is rejected 422 (Task 4).
- Reply edited after 48 hours: refused 409 (Task 4).
- Rejected review: patient sees reason; the reason text is never shown publicly (Task 2, 3).

---

### Task 1: Shared contract

**Files:**
- Modify: `packages/shared/src/reviews.ts`, `packages/shared/src/endpoints.ts`, `packages/shared/src/index.ts` (if re-exports needed), `packages/shared/CONTRACT.md`
- Test: `packages/shared/src/reviews.test.ts` (create if absent; follow the nearest existing `*.test.ts`)

**Interfaces:**
- Produces (all in `reviews.ts`):
  - `REJECTION_REASONS = ['not_a_visit','personal_info','abusive','spam','other'] as const`; `RejectionReasonSchema`; `type RejectionReason`.
  - `RejectReviewRequestSchema = { reason: RejectionReason, note?: string(max 500) }` strict.
  - `REPLY_MAX = 1000`, `REPLY_EDIT_HOURS = 48`; `ReplyToReviewRequestSchema = { text: trim, min 2, max REPLY_MAX }` strict.
  - `MyReviewSchema` gains `rejection: { reason, note: string|null } | null` and `reply: { text, at, canEditUntil: IsoDateTime|null } | null`.
  - `AdminReviewItemSchema = { id, doctor: {id,name,slug}, reviewerName, ratings, wouldRecommend, reason, text, state, fraudScore: number, fraudSignals: string[], reportCount: number, submittedAt }`; `AdminReviewListSchema = { items, nextCursor }` (use `pageSchema`).
  - `DoctorReviewItemSchema = PublicReviewSchema` plus nothing else; `DoctorReviewsConsoleSchema = { pendingCount: number, items: PublicReview[], nextCursor }`.
- `ENDPOINTS.platform.reviews = '/platform/reviews'`, `.reviewApprove(id)`, `.reviewReject(id)`; `ENDPOINTS.console.workspaceReviews(unitId)`, `.workspaceReviewReply(unitId, reviewId)` (follow how `workspaceProfile` is named).

- [ ] **Step 1: Write failing tests** `RejectReviewRequestSchema` rejects reason `'rude'` and `note` over 500; `ReplyToReviewRequestSchema` rejects `''`, rejects 1001 chars, trims, accepts 1000; `MyReviewSchema` parses an object with `rejection: null, reply: null`.
- [ ] **Step 2: Run** `pnpm --filter @doqto/shared test` → FAIL (exports missing).
- [ ] **Step 3: Implement** the schemas and endpoint entries above; add a "Reviews: moderation and reply" section to `CONTRACT.md` listing the new routes and the rule that every review starts `held_for_review`.
- [ ] **Step 4: Run** `pnpm --filter @doqto/shared test && pnpm -r typecheck` → PASS (other packages may fail to typecheck until later tasks fill `MyReview` fields; fix by updating `toMyReview` in Task 2 and mock data in web).
- [ ] **Step 5: Commit** `feat(shared): review moderation and reply contract`.

### Task 2: Submit and edit wait for approval

**Files:**
- Modify: `apps/api/src/reviews/review.schema.ts` (add `rejection?: { reason, note?, by, at }`, extend `ReviewReply` with `editableUntil` Date), `apps/api/src/reviews/fraud-score.ts` (`verdictFor`), `apps/api/src/reviews/reviews.service.ts` (`create`, `update`, `toMyReview`, `refreshDoctor`), `apps/api/src/reviews/fraud-score.spec.ts`, `apps/api/test/reviews.e2e-spec.ts`
- Test: same spec and e2e files

**Interfaces:**
- Produces: `verdictFor(score: number): { state: 'held_for_review'; countsInSummary: false }` (always). `toMyReview` fills `rejection` and `reply` per Task 1. `publicList` unchanged (already `state: 'published'`).

- [ ] **Step 1: Update tests first.** In `fraud-score.spec.ts` change verdict expectations: every score (0, 39, 40, 70, 100) gives `held_for_review`. In `reviews.e2e-spec.ts`: a clean review is `held_for_review` after POST, absent from `GET /doctors/:id/reviews`, present in `GET /reviews/mine/:appointmentId`, doctor `ratingSummary` unset. Add: editing a review that an admin has published (set state in the DB directly in the test) returns it to `held_for_review` and removes it from the public list. Existing tests that expect instant publishing: set the review to `published` via the model before asserting the public list.
- [ ] **Step 2: Run** `pnpm --filter api test -- fraud-score` and the e2e command in `apps/api/package.json` for `reviews` → FAIL.
- [ ] **Step 3: Implement.** `verdictFor` always held; `create`/`update` stop setting `publishAt`; `update` also clears `rejection`; `refreshDoctor` is still called (it recomputes from `published`). `toMyReview`: `rejection` only when `state === 'hidden'` and `rejection` exists; `reply.canEditUntil` = `editableUntil` if in the future else null.
- [ ] **Step 4: Run** the same commands → PASS.
- [ ] **Step 5: Commit** `feat(api): reviews wait for admin approval`.

### Task 3: Admin approve and reject

**Files:**
- Create: `apps/api/src/console-auth/platform-reviews.service.ts`, `apps/api/src/console-auth/platform-reviews.controller.ts`, `apps/api/test/review-moderation.e2e-spec.ts`
- Modify: `apps/api/src/console-auth/console-auth.module.ts` (register controller and service; import `ReviewsModule`), `apps/api/src/reviews/reviews.service.ts` (nothing new; reuse `refreshDoctor`)

**Interfaces:**
- Produces on `PlatformReviewsService`: `list(q: { state?: 'held_for_review' | 'reported'; cursor?: string; limit?: number }): Promise<Page<AdminReviewItem>>` (sort `fraud.score` desc, then `submittedAt` asc; `reported` = `reports.0` exists and state `published`); `approve(adminId, id): Promise<AdminReviewItem>`; `reject(adminId, id, body: RejectReviewRequest): Promise<AdminReviewItem>`.
- Routes: `GET /platform/reviews`, `POST /platform/reviews/:id/approve`, `POST /platform/reviews/:id/reject` (200), copying the guard and DTO style of `PlatformApplicationsController`.
- Consumes: `ReviewsService.refreshDoctor(doctorId)` (exported), `AuditService.record`.

- [ ] **Step 1: Write failing e2e** (`review-moderation.e2e-spec.ts`, reuse helpers from `reviews.e2e-spec.ts`): queue lists the held review highest fraud first; approve sets `published`, `publishAt`, appears in the public list and fills `ratingSummary` after 5 counted reviews or at least `ratingSummary` recompute is invoked; second approve → 409; reject with `reason: 'abusive'` → `hidden`, patient `GET mine` shows `rejection.reason`, public list excludes it; reject without reason → 400; a non-admin/console user → 401/403; audit log has one record per decision.
- [ ] **Step 2: Run** the e2e → FAIL (404 routes).
- [ ] **Step 3: Implement.** Approve and reject use `findOneAndUpdate({ _id, state: 'held_for_review' })` (or `published` for reject of a reported review) so a decided review gives 409; approve sets `publishAt: now`, `countsInSummary` computed by `refreshDoctor`; reject stores `rejection`, sets `hidden`; both call `refreshDoctor` and `audit.record` (copy the call shape at `platform-profile-changes.service.ts:120`).
- [ ] **Step 4: Run** the e2e and `reviews.e2e-spec` → PASS.
- [ ] **Step 5: Commit** `feat(api): admin queue to approve or reject reviews`.

### Task 4: Doctor reply from the console

**Files:**
- Create: `apps/api/src/console-auth/unit-reviews.service.ts`, `apps/api/src/reviews/reply-guard.ts`, `apps/api/src/reviews/reply-guard.spec.ts`, `apps/api/test/review-reply.e2e-spec.ts`
- Modify: `apps/api/src/console-auth/workspaces.controller.ts` (add `GET :id/reviews`, `PUT :id/reviews/:reviewId/reply`), `console-auth.module.ts`, `apps/api/src/notifications/*` (one in-app notice to the patient, following how `ReviewJobs.nudge` sends)

**Interfaces:**
- Produces: `checkReply(text: string, reviewerName: string): { ok: true } | { ok: false; reason: 'phone' | 'name' }` in `reply-guard.ts` (phone = 10+ digits ignoring spaces/dashes/+91; name = case-insensitive whole-word match of the reviewer's first name, ignoring names under 3 letters). `UnitReviewsService.list(accountId, unitId, q)`: `Promise<DoctorReviewsConsole>`; `.reply(accountId, unitId, reviewId, body: ReplyToReviewRequest, now?)`: `Promise<PublicReview>`.
- Consumes: `WorkspacesService.open` and `requireOwner(ws)` as in `unit-profile.service.ts:44-50`; `Doctor` found with `{ unitId: ws.unitId }`.

- [ ] **Step 1: Write failing tests.** Unit: `checkReply('Call 98765 43210', 'Asha D.')` → phone; `checkReply('Thanks Asha', 'Asha D.')` → name; `checkReply('Thank you for the feedback', 'Asha D.')` → ok. E2E: list returns only this doctor's `published` reviews plus `pendingCount` of `held_for_review` (no pending text in payload); reply on a published review → 200 and shows in the public list; reply on `held_for_review` → 409; another doctor's review → 404; staff (non-owner) → 403; phone in text → 422; a second `PUT` within 48h edits the reply; after 48h (pass `now`) → 409; patient receives one notification.
- [ ] **Step 2: Run** unit and e2e → FAIL.
- [ ] **Step 3: Implement.** `reply` sets `{ text, by: accountId, at, editableUntil: at + 48h }` on first post; later edits keep `at`, replace text, only while `now <= editableUntil`; never touches `state`, `countsInSummary` or `fraud`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(api): doctor replies to approved reviews from the console`.

### Task 5: Admin console screen

**Files:**
- Create: `apps/console/src/components/admin/reviews-queue.tsx`, `apps/console/src/components/admin/reviews-queue.test.tsx`
- Modify: `apps/console/src/app/(app)/admin/reviews/page.tsx` (render the queue instead of `PlannedScreen`), `apps/console/src/lib/admin-api.ts` (`listReviews`, `approveReview`, `rejectReview`, `reviewsKey`), `apps/console/src/lib/admin-config.ts` (drop the `phase` marker for reviews as other finished items do), `apps/console/src/i18n/admin/en.ts` and `hi.ts`

**Interfaces:** Consumes `AdminReviewListSchema`, `RejectReviewRequest` (Task 1) and the routes from Task 3.

- [ ] **Step 1: Write failing component test** (follow `profile-changes.tsx` test style if one exists, else `app-chrome.test.tsx`): renders pending items with doctor name, stars, text, risk badge; Approve calls the endpoint and removes the row; Reject opens a reason picker and sends `{reason}`; empty state text.
- [ ] **Step 2: Run** `pnpm --filter console test -- reviews-queue` → FAIL.
- [ ] **Step 3: Implement** the screen modelled on `profile-changes.tsx` (list with filter chips: Waiting, Reported); show fraud signals as small chips; both languages.
- [ ] **Step 4: Run** the test and `pnpm --filter console typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(console): admin reviews queue`.

### Task 6: Doctor console Reviews screen

**Files:**
- Create: `apps/console/src/components/clinic/reviews-screen.tsx`, `reviews-screen.test.tsx`, `apps/console/src/app/(app)/clinic/reviews/page.tsx`
- Modify: `apps/console/src/lib/app-config.ts` (reviews item loses `phase`), `apps/console/src/lib/api.ts` or a new `reviews-api.ts` beside it, `apps/console/src/i18n/messages/en.ts` and `hi.ts`

**Interfaces:** Consumes `DoctorReviewsConsoleSchema`, `ReplyToReviewRequest`, routes from Task 4; active unit id as the other clinic screens obtain it (see `queue-screen.tsx`).

- [ ] **Step 1: Write failing test:** shows approved reviews with ratings and a Reply button; "N waiting for approval" line with no text; posting a reply shows it and switches the button to Edit while `canEditUntil` is in the future; 422 error shows "Don't include phone numbers or the patient's name"; staff-role (403) shows the no-access state used elsewhere.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with a short ethics note above the reply box ("Do not share medical details").
- [ ] **Step 4: Run** test and typecheck → PASS.
- [ ] **Step 5: Commit** `feat(console): doctor reviews and reply`.

### Task 7: Patient app states

**Files:**
- Modify: `apps/web/src/components/reviews/*` (the review form/"my review" view; find with `ls apps/web/src/components/reviews`), `apps/web/src/lib/api/reviews.ts`, `apps/web/src/lib/demo-reviews.ts`, `apps/web/src/components/doctor-page/profile-view.tsx` (already renders `reply`; confirm), `apps/web/src/i18n/messages/en.ts` and `hi.ts`
- Test: `apps/web/src/lib/api/reviews-flow.test.ts` and the component's test

- [ ] **Step 1: Write failing tests:** a `held_for_review` review shows "Being checked, it will appear after approval"; `hidden` with `rejection.reason` shows "Not published" plus the reason in plain words; `reply` shows on the patient's own review; demo data parses with the new `MyReview` shape.
- [ ] **Step 2: Run** `pnpm --filter web test -- reviews` → FAIL.
- [ ] **Step 3: Implement**; update demo/sample data so the web typechecks.
- [ ] **Step 4: Run** web tests and `pnpm -r typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(web): patient sees review approval status, rejection and reply`.

### Task 8: Docs and full verification

**Files:** Create `docs/adr/0009-admin-only-review-approval.md`; Modify `docs/doqto-technical-design.md` (5.5 fraud score is a hint, 5.6 reply lives in the console), `BACKLOG.md`, `docs/adr/README.md` index.

- [ ] **Step 1:** Write the ADR (context, decision, consequences: slower publishing, admin workload, clinic has no moderation power) and update TDD 5.5 and 5.6.
- [ ] **Step 2: Run** `pnpm -r typecheck && pnpm -r test` and the API e2e suite → all pass; report any failure verbatim.
- [ ] **Step 3: Manual check** in demo mode: submit a review as a patient, see it "being checked", approve in `/admin/reviews`, reply in `/clinic/reviews`, see both on the doctor page.
- [ ] **Step 4: Commit** `docs: admin-only review approval`.

---

## Self-review

- Spec coverage: lifecycle (T2), admin queue and audit (T3), reply rules and owner-only (T4), admin and doctor screens (T5, T6), patient states (T7), contract (T1), doc updates (T8). Non-goals (appeals, transparency, clusters, clinic role) have no tasks, as intended.
- Type names match across tasks: `RejectReviewRequest`, `ReplyToReviewRequest`, `AdminReviewItem`, `DoctorReviewsConsole`, `checkReply`.
- Risk: the existing working tree has uncommitted lab-report changes (`git status` at session start); create a branch for this work and commit only the review files.
