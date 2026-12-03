# Labs module: status report for the product owner

Date: 2026-11-29. Branch: feature/hospital-clinic-service. Contract version when written: 6.40.0 (`packages/shared/CONTRACT.md`).
Evidence: code, tests and docs read for this report. No tests or servers were run. Test counts are counts of test blocks in the files, not pass results. Anything not checked is marked "not verified".

> **Update 2026-12-03.** Live story progress is tracked in `docs/plans/labs-completion-plan-and-stories.html`: **15 of 44 Built (~34%)**, **~40%** with Partial at half credit, **10 of 14 Must Built**. This Nov report’s 60% figure is a feature inventory from that date and is no longer the headline.

## 1. Headline

**Labs is about 60% complete** (the audit says 65%). *Superseded for planning by the 3 Dec 2026 story recount above.*

How it was scored: built scope divided by planned scope, rounded to the nearest 5.
- Built: 24 items (list at the end of section 2), plus half credit for 3 partial items (lab settings, expiry, report in live mode) = 25.5.
- Planned: the 24 built items plus 20 open items from section 4 (all rows except push, reviews, reminders and report sharing, which are later ideas) = 44.
- 25.5 / 44 = 58%, rounded to 60%.

**Verdict.** The core lab journey works in code and in demo mode. A patient searches labs, sends a request, the lab accepts, collects, processes and uploads a report, and the patient downloads it and gets a copy in Records. Staff roles and a collector role exist. It is not ready for real users. There are no alerts to patients or labs, the lab profile screen is a placeholder, there is no payment, invoice or settlement, and report upload is off in live mode until the lawyer confirms the legal points (ADR 0008). Nothing has been run in a real browser or against real storage.

**Is the audit's 65% still right?** Close, but its gap list is out of date on one point. The audit lists "copy report into Records" as missing. It is built (contract 6.17.0 and 6.17.1, tests in `lab-records.e2e-spec.ts`). Its other gaps are still true. On the audit's own weighting, the built core is strong and the money, alerts and profile side is almost empty, so 60 to 65% is a fair range.

## 2. What is built, by layer

### API (`apps/api/src/labs/`, 6 files, about 1,260 lines)

Patient and public routes (7):

| Route | Purpose |
|---|---|
| GET `/labs`, GET `/labs/:slug` | Search labs (by test, lab name, city) and the lab page |
| POST `/labs/:slug/bookings` | Patient sends a request (no payment) |
| GET `/me/lab-bookings`, GET `/me/lab-bookings/:id` | Patient's list and detail |
| POST `/me/lab-bookings/:id/cancel` | Cancel before the sample is collected |
| GET `/me/lab-bookings/:id/report` | Time-limited report download link |
| POST `/me/lab-bookings/:id/records` | Save a report copy to Records |

Console routes (9), under `/console/workspaces/:unitId/lab`:

| Route | Purpose |
|---|---|
| GET `catalogue` | Categories and tests |
| POST `categories`, POST `tests`, PATCH `tests/:testId` | Manage the catalogue, switch tests off |
| GET `bookings`, GET `collectors` | Request queue, staff who can collect |
| POST `bookings/:id/decision` | Accept or reject (with reason) |
| POST `bookings/:id/progress` | Arrived, collected, processing, could not collect (with reason) |
| PUT `bookings/:id/assignee` | Assign a collector |
| PUT `bookings/:id/report` | Upload or replace the report |

Lab approval by Doqto staff reuses the shared provider approval routes (not lab-specific).

### Data model
4 collections: `labs`, `labCategories`, `labTests`, `labBookings` (`lab.schema.ts`). Booking status history is kept.

### Console screens (`apps/console/src/app/(app)/lab/**`)

| Screen | Status |
|---|---|
| Dashboard | Built |
| Bookings | Built |
| Catalogue | Built |
| Collection (collector view) | Built |
| Reports | Built |
| Staff | Built (shared staff screen, lab permissions) |
| Profile | **Placeholder: renders `PlannedScreen`** |
| Settings | **Partial: shared services settings, then a `PlannedScreen` below it** |

6 built, 1 placeholder, 1 partial.

### Admin screens
Labs list and lab detail (`admin/labs`, `admin/labs/[id]`) are built. They use the shared provider list and detail components, so they are generic. Lab-specific admin data (catalogue, bookings, problems) is not verified and likely absent.

### Patient web
4 of 4 screens built: `/labs` (search), `/labs/[slug]` (lab page and booking form), `/lab-bookings` (list), `/lab-bookings/[id]` (detail, cancel, report, save to Records). ADR 0008 requires a notice on the booking form; whether it is on the form is not verified.

### Notifications
None. No WhatsApp, push, SMS or email call exists in `apps/api/src/labs/` (searched). Patients must open the site to see a change. Labs are not told of new requests.

### Jobs
None. A request nobody answers within a day expires, but only when a list is read (`expireStale`). Not verified whether any timed job touches labs.

### The 24 built items used for scoring
Search labs; lab page; booking request with rules (past days, unknown tests, home collection); patient list; patient detail; patient cancel; expiry (read-time); report download link; report copy to Records (automatic); copy on request; delete and account-delete rules for the copy; catalogue categories; catalogue tests; test on/off; request queue; accept or reject; progress steps; could-not-collect with reason; collector assignment; collector-only view; report upload; staff permissions; admin approval and listing; console dashboard.

## 3. Test coverage (counted, not run)

| Layer | Count | Notes |
|---|---|---|
| API unit | 0 | No lab spec file under `apps/api/src` |
| API e2e `labs.e2e-spec.ts` | 9 | Approval, catalogue, search, full journey, reject and cancel, validation, expiry, staff rights |
| API e2e `lab-staff.e2e-spec.ts` | 6 | Permission matrix, collector scope, arrival, no-show reason, report right |
| API e2e `lab-records.e2e-spec.ts` | 8 | Copy to Records, privacy, replace, delete, account deletion, copy on request |
| Shared | About 11 lab mentions in 3 files | `contract-v6.spec.ts`, `unit-forms.spec.ts`, `search-and-favourites.spec.ts`. No `labs.spec.ts` |
| Console | 0 | No test file covers lab screens |
| Web | 3 | `lab-bookings-page.test.tsx`: error and retry states only |

Total: 23 API e2e plus 3 web = 26 test blocks.
Gaps: no console tests; no web tests for the booking form, search or report download; no unit tests; no browser run (no Playwright lab test found); no live-storage run. Pharmacy has about ten console test files and many web tests.

## 4. What is NOT built or partial

Size: S = half day, M = one day, L = two days (estimates, not measured).

| # | Feature | Why it matters | Size | Blocker or dependency |
|---|---|---|---|---|
| 1 | Patient alerts (WhatsApp, email) for accepted, collected, report ready | Patients will not know the report is ready | M | Pharmacy notification code can be reused; needs approved WhatsApp templates |
| 2 | Lab alerts: new request, cancellation | Requests expire after one day if unseen | M | Same as 1 |
| 3 | Push alerts (later) | Audit lists it | L | No push channel seen in the repo (not verified) |
| 4 | Lab profile screen (placeholder) | Lab cannot edit address, hours, photo | M | Decide if edits wait for Doqto review, as for doctors |
| 5 | Lab settings screen (partial) | Home collection options, alert choices | M | Owner decides which settings |
| 6 | Timed expiry job (partial) | Expiry only happens when someone reads a list | S | None |
| 7 | Report upload in live mode (partial) | Switch is off outside demo | S | Lawyer sign-off, ADR 0008 |
| 8 | Real-browser click-through (staff, lab, report download) | Never done; audit flags it | M | Running stack |
| 9 | Live storage run for reports | Only demo storage is covered by tests | S | Real storage keys |
| 10 | Test packages (checkups) | Common lab product | L | Pricing rules |
| 11 | In-lab payment record | Lab marks "paid at lab" | S | None |
| 12 | Online payment for lab bookings | Today the request is free of payment | L | Owner decision |
| 13 | Refunds | Only if 12 is built | M | 12 |
| 14 | Commission and settlements | Doqto cannot earn per booking | L | 12 and a commission decision |
| 15 | Invoices and receipts | Needed with payments | M | 12 |
| 16 | Lab revenue dashboard | Lab cannot see earnings | M | 12 |
| 17 | Admin lab controls (problems, hide, stats) | Pharmacy has them; labs only approve and suspend | M | Money parts need 12 |
| 18 | Lab reviews (later) | Trust signal | L | Owner decision; ADR "payments never influence reviews" applies |
| 19 | Search toggle Doctors / Labs | Patients cannot find labs from the main search; `/search` in contract 6.22 covers hospitals and doctors only | S | None |
| 20 | Home-collection routing (distance, slots) | Collectors are assigned by hand | L | Maps; pharmacy distance code may help |
| 21 | Reminders, fasting prep notes (later) | Fewer no-shows | M | 1 |
| 22 | Report sharing with a doctor (later) | Patients will ask | L | New ADR, out of scope per ADR 0008 |
| 23 | Hindi copy review on lab screens | Audit lists it | S | A reviewer |
| 24 | Console and web tests, Playwright journey | Safety net | M | None |

Later ideas (not counted in the 44): rows 3, 18, 21, 22.

### Pharmacy compared with labs

| Capability | Pharmacy | Labs |
|---|---|---|
| Staff roles | Yes | Yes, including collector |
| Expiry job | Yes (`pharmacy-pickup-expiry.service.ts`) | Read-time only |
| Notifications | Yes (`pharmacy-notifications.service.ts`) | None |
| Ledger | Yes (`pharmacy-ledger.service.ts`) | None |
| Invoices | Yes (`pharmacy-invoices.service.ts`) | None |
| Disputes | Yes (`pharmacy-disputes.service.ts`) | None |
| Revenue dashboard | Yes (`pharmacy-revenue.service.ts`) | None |
| Settlements | Yes (console `settlements.test.tsx`) | None |
| Admin controls (hide, suspend, delivery fee) | Yes | Approve and suspend only |
| Payments, cash on delivery | Yes (contract 6.40.0) | None |
| Tests | Many console and web files | 26 blocks, none in console |

Much of the pharmacy code can be copied or reused for labs.

## 5. Features to develop (prioritised)

**Must do before real users**
1. Patient and lab alerts (rows 1, 2). Question: WhatsApp only, or email too?
2. Lab profile and settings screens (4, 5).
3. Report go-live: lawyer sign-off and live storage (7, 9). Question: when is sign-off expected?
4. Timed expiry job (6).
5. Real-browser click-through (8).
6. Search toggle Doctors / Labs (19).
7. Hindi copy review (23).

**Next**
8. Payment model: decide, then in-lab payment record (11) or online payment (12) with refunds (13). Question: online or at the lab?
9. Invoices and lab revenue dashboard (15, 16).
10. Admin lab controls (17).
11. Console and web tests (24).

**Later**
12. Commission and settlements (14), test packages (10), home-collection routing (20), reviews (18), reminders (21), push (3), report sharing (22).

## 6. Where we stand

Risks:
- **Legal.** ADR 0007 bans stored health data until the privacy-law review. ADR 0008 allows reports in the patient's own Records, but live launch needs the lawyer to confirm. Upload is on only in demo (`LAB_REPORTS_ENABLED`).
- **Mock-only screens.** The patient web tests and demo handlers use mocks. No browser run has been done.
- **No alerts.** A lab can miss requests.
- **No money.** The PRD's revenue table lists a flat partner fee of Rs 5-10k a month per lab or pharmacy. That may mean no commission system is needed for labs (question 2 below).

| Proven (API e2e with demo storage, 23 test blocks) | Not proven |
|---|---|
| Request, accept, collect, report, cancel, expiry, staff rights, Records copy | Real storage, real browser, real WhatsApp, real phones |

Suggested next 6 stories:

| # | Story | Size |
|---|---|---|
| 1 | Lab alerts to patient and lab (reuse pharmacy notifications) | M |
| 2 | Lab profile and settings screens | L |
| 3 | Search toggle Doctors / Labs and Hindi copy review | M |
| 4 | Timed expiry job and console and web tests | M |
| 5 | Browser click-through with live storage; fix what it finds | M |
| 6 | Payment decision, then in-lab payment record or online payment | S to L |

Rough total: 7 to 9 days (sum of the estimates, not a commitment).

## 7. Open questions for the owner
1. When will the lawyer confirm the points in ADR 0008 so reports can go live?
2. Do labs pay a flat monthly fee (PRD) or a commission per booking? This decides if settlements and revenue screens are needed.
3. Should patients pay online for lab tests or always at the lab?
4. WhatsApp only for alerts, or email too? Is push needed in phase 1?
5. Is home collection part of the first launch, and are collectors always lab staff?
6. Are test packages and lab reviews needed before the first labs go live?
7. Should patients be able to share a report with their doctor? This needs a new legal decision.
