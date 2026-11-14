# Clinics and doctors: the long-term model

**Status:** Accepted for building, 2026-11-15. Step 2 of section 11 (the rename to `doctor`) is built. Decision record: [ADR 0009](../adr/0009-doctor-and-facility-are-separate-services.md).
**Related:** [console and partner platform plan](./console-and-partner-platform-plan.md), [ADR 0007](../adr/0007-no-clinical-data-phase-1.md), [ADR 0008](../adr/0008-lab-reports-in-patient-records.md).

## 1. The decision in one paragraph

A **doctor** is a person with their own verified service, profile and login, exactly as today. A **facility** (a clinic, polyclinic or hospital) is a separate service that owns one or more **places** and lists doctors by an **affiliation** that the doctor accepts. Bookings, the queue, chat and reviews stay with the doctor, tagged with the place. A facility's front desk can work the queue of a doctor at the facility's place, only as far as that doctor allows. Nothing existing changes for solo doctors.

## 2. Why this will not need patching later

The usual way this goes wrong is to bolt "many doctors" onto a model that assumed one. This design avoids that on seven points, each decided now even where the screen comes later:

| Pressure later | How the model already absorbs it |
| --- | --- |
| A doctor works at two clinics | Booking, queue, schedule and status are already keyed by (doctor, place, date). An affiliation is just one more place for the doctor. |
| A clinic has branches or is a chain | A facility owns **many places**; an owner may hold many facilities. Nothing assumes one address per service. |
| A doctor leaves, or a clinic is suspended | Affiliation has a state machine and an end date. Published listings are derived from it, never hand-edited. |
| A receptionist must not read everything | Access is a **delegation** the doctor grants per affiliation, in levels, and is scoped to one place. It is never a role on the doctor's own service. |
| Money moves to the clinic | The affiliation reserves a `payee` field (doctor by default). Reviews and chat stay with the doctor. |
| A doctor is not on Doqto yet | The affiliation can be an invitation to someone who has not registered (later, not built now); it activates when they do. |
| Hospitals, departments | `facilityType` is a label, not a code path. Departments would be places or tags later; no new service kind. |

## 3. Vocabulary

- **Doctor service** (internal kind `doctor`). One person: registration number, qualifications, profile, photo, own login and staff. Today's console "Clinic" service is this. It is renamed (section 11).
- **Facility service** (internal kind `facility`, always shown as **Hospital / Clinic** in English, and **अस्पताल / क्लिनिक** in Hindi). A legal entity that applies, is verified by Doqto and owns places. The name is the same for every facility; `facilityType` (clinic, polyclinic, hospital, nursing home) is only a detail on its page.
- **Place** (existing collection `clinics`). An address where patients are seen: name, address, geo, phone, photos. A doctor's own practice is a place owned by the doctor service; a facility's branch is a place owned by the facility service. The collection keeps its name to avoid a risky rename; the word "place" is used in new code and screens.
- **Affiliation** (new). A doctor works at a facility's place.
- **Front desk**. The facility's own staff who run reception.

## 4. Domain model

```
Organization ──< Unit (kind: doctor | facility | lab | pharmacy)
                  │                       │
                  │ owns                  │ owns
                  ▼                       ▼
      Doctor (1 per doctor unit)     Place (1..n per facility; 1 per doctor)
                  │                       ▲
                  └──── Affiliation ──────┘   status, consent, payee
                          │
                          └── Schedule (doctor, place)         existing
                              Appointment (doctor, place, day) existing
                              Queue / token / live status      existing, keyed the same
```

### 4.1 What stays as it is (verified in the code)

- `appointments.doctorId` and `appointments.clinicId` (the place) are both required. A booking is already "this doctor, at this place".
- Queue tokens, position, the queue lock and the doctor's live status are scoped by (doctorId, clinicId, date).
- `schedules` are unique per (doctorId, clinicId). `doctors.clinicIds` already lists a doctor's places.
- A review belongs to a doctor and to one verified appointment, so a facility rating can be derived from the reviews of appointments at its places.
- `Unit` / `Membership` (account, unit, role, permissions) and the staff screens work for any kind.
- A legacy front-desk service already runs queue actions for a place's staff. The new facility front desk reuses its rules instead of inventing new ones.

### 4.2 What changes

1. `Unit.kind` gains `facility`; the old `clinic` kind becomes `doctor` (migration in section 11).
2. The unique index `(organizationId, kind)` becomes partial: it stays unique for `doctor`, `lab` and `pharmacy`, and is dropped for `facility`, so one owner can run several facilities.
3. New collection `affiliations`.
4. New facility permissions and a delegated-access check (section 6).
5. Publishing builds facility pages and doctor-card places from affiliations (section 7).

### 4.3 `affiliations`

| Field | Meaning |
| --- | --- |
| `doctorId`, `doctorUnitId` | The doctor. |
| `placeId`, `facilityUnitId` | The facility's place. |
| `status` | `invited`, `requested`, `active`, `declined`, `ended`. |
| `initiatedBy` | `facility` or `doctor` (who started it) and the account. A request by the doctor and an invitation by the facility are the same record. |
| `respondedAt`, `endedAt`, `endedBy`, `endReason` | History. A record is never deleted; ending sets `ended`. |
| `consent.frontDesk` | `none`, `view`, `queue`, `manage`, set by the doctor, changeable any time. |
| `title`, `order` | Shown on the clinic page ("Consultant physician"), set by the facility, approved by the doctor. |
| `payee` | `doctor` (default) or `facility`. **Reserved, not used** until payouts are designed. |
| `createdAt`, `updatedAt` | |

Indexes: unique `(doctorId, placeId)` where status is `invited`, `requested` or `active` (no duplicates, but a doctor can return after `ended`); `(facilityUnitId, status)`; `(doctorUnitId, status)`.

### 4.4 State machine

```
            facility invites                doctor accepts
   (none) ───────────────────► invited ───────────────────► active ──► ended
      │                           │ doctor declines            ▲  either side, any time
      │ doctor asks               ▼                            │
      └──────────────────────► requested ── facility accepts ──┘
                                  │ facility declines ► declined
```

Rules: only the other side can accept; only an **approved** doctor and an **approved** facility can be linked; ending is always allowed and never cancels existing bookings (section 9); `declined` and `ended` can be started again as a new record.

## 5. Identity and discovery of doctors

- A facility finds a doctor by the **public doctor ID** (the `DR-…` code the doctor already has) or by registration number. Never by free search of phones, which would let anyone list who is on the platform.
- Invitations are rate limited and logged. A doctor sees who invited them, the facility's verified status and place before accepting.
- A doctor's own service is unchanged by being linked. Their profile, photo, fee, schedule at their own place and approval flow are theirs alone.

## 6. Authorization (the part that must be right)

Today access is "a member of this unit with this permission". That stays. Delegation is added next to it, not inside it.

**Facility permissions** (kind `facility`): `frontdesk` (work the queue of linked doctors), `doctors` (invite and manage affiliations), `reviews` (read), and the owner-only screens (profile, settings, staff), matching the clinic and lab pattern and its test matrix.

**The rule for acting on a doctor's work at a facility.** A facility member may perform action A on appointment X only if **all** hold:

1. They are an active member of the facility unit with `frontdesk`.
2. There is an `active` affiliation for X's doctor at X's place, with `consent.frontDesk` at or above A's level.
3. `X.clinicId` equals the affiliation's `placeId`. A doctor's other places and online or home bookings are invisible.
4. The doctor and the facility are both still `verified`.

| Level | Allowed for the front desk |
| --- | --- |
| `none` | Nothing. The doctor appears on the clinic page but the desk cannot see their bookings. |
| `view` | The day sheet: patient name, phone, time, status, at this place only. |
| `queue` | Check-in, walk-ins, call next, no-show, move, the visit code. |
| `manage` | Also accept or decline online bookings at this place. |

**Never delegated, at any level:** chat with patients, the doctor's profile and fee, earnings, other places, reviews replies, anything clinical (ADR 0007).

The doctor's own staff keep seeing all of that doctor's places (same person, same legal responsibility). Both sides acting on one queue is already safe: queue actions go through the per-(doctor, place, day) lock and the status guards, and every action records who did it and in which capacity (`doctor staff` or `facility front desk`).

Implementation: one `PlaceAccess` service, used by every queue and appointment route. It replaces the per-route ad hoc checks and is the single place the four conditions live. A permission matrix test (like the clinic and lab ones) runs every action at every level.

## 7. Publishing and search

Public data is derived, never edited by hand (same principle as today's `UnitPublishingService`).

- **Facility approved** → publish the facility listing and its places (`isListed` from verified and complete, as for doctors).
- **Affiliation activated or ended, doctor or facility suspended** → one function recomputes (a) the doctor's `clinicIds` and the places shown on the doctor card and page, and (b) the facility page's doctor list. Run in the same step as the change, with the rollback pattern already used for profile changes.
- **Search by name** (requirement, 15 Nov 2026): a patient can find a Hospital / Clinic by its name, and a doctor by the name of the place they work at. See section 7.1.
- **Cards**: a facility card shows name, address, photo, number of doctors and the earliest slot among its doctors. A doctor card shows every place. The facility page lists linked doctors with photo, speciality and next slot.
### 7.1 Search by hospital or clinic name

Today `GET /doctors?q=` matches the **doctor's name only** (a case-insensitive match on `name`). A patient who types "Sharma Clinic" or "City Hospital" finds nothing, even for a solo doctor. The target:

- One search box matches, per word: the name of a **Hospital / Clinic**, the name of a **place** (this includes a solo doctor's own clinic name), the **doctor's name**, the **speciality** (its English or Hindi name, or an everyday word such as "skin", "heart" or "child"), and the **address**: street, **area**, **city**, **district**, **state** and **pincode**. Two or more characters, as today. **Every word must match something, so each word narrows the result** ("civil lines bareilly").
- Results are **typed**: a "Hospitals and clinics" group and a "Doctors" group. Searching a facility's name returns the facility **and the doctors who work there**, so the patient can choose either.
- Matching is forgiving and safe: case and accent insensitive, matches the start of any word ("sharma" finds "Dr Sharma's Clinic"), special characters are text and never a pattern (the same rule as lab search), and Hindi names match the Hindi text a facility entered.
- **Step 1 (built, 15 Nov 2026):** the words are matched at query time against the doctor's name and city, the speciality names and everyday words, and the place records (name and address), with no new stored field to keep in step. Fine for tens or hundreds of doctors per city. **Step 2, when scale needs it:** a derived `searchText` kept with each listing and rebuilt when a name, address or affiliation changes (and then a search service), without changing the API.
- Filters keep working together with the name: city, speciality and near-me narrow the matches.
- API: `GET /doctors?q=` also matches place names (backward compatible); new `GET /facilities?q=&city=`; and one `GET /search?q=` that returns both groups for the main search box. The same query shape and error rules as today.
- A facility's **slug** includes the city (like labs), so two "City Clinic" entries in different cities do not clash. A name is not required to be unique.

Visibility needs `active` affiliation **and** doctor listed **and** facility listed. `consent.frontDesk = none` still lists the doctor.

## 8. What belongs to whom

| Thing | Owner | Facility can see |
| --- | --- | --- |
| Profile, photo, fee, registration | Doctor | Public parts only |
| Weekly schedule | Doctor, per place | Their hours at this place (to show slots) |
| Booking, visit code, payment | Doctor + place | Per consent level, this place only |
| Chat | Doctor and patient | Never |
| Review | Doctor (tied to the visit) | Aggregate rating of the place; replies stay with the doctor |
| Queue and live status | Doctor + place + day | Per consent level |
| Earnings and payouts | Doctor (facility if `payee` says so, later) | Not designed yet |

## 9. Lifecycle cases decided now

| Case | Behaviour |
| --- | --- |
| Doctor leaves a facility | Affiliation `ended`. Disappears from the facility page and the place leaves the doctor's card at once. New bookings at that place stop. **Existing future bookings stay valid** and the doctor still serves them, or cancels through the normal cancel and refund flow. |
| Facility suspended or sent back | Its page and places are hidden. Affiliations stay `active` (so they resume when approved again) but nothing is bookable there. Existing bookings are shown to the doctor to handle, with the same refund rules as a doctor cancelling. |
| Doctor suspended | Removed everywhere. Facility sees the doctor as unavailable. |
| Facility changes a place's address | Goes through the same approval as a profile change, because patients rely on it. |
| Doctor's schedule at a facility | Set by the doctor, per place. The facility never edits it (it may later propose hours; the doctor accepts). |
| Two facilities, overlapping hours | The doctor's schedule check already refuses overlapping sessions across places (to be confirmed and tested in story 5). |
| Walk-in at a facility | A queue action at that place, allowed at `queue` level. |
| Patient already booked, doctor changes consent to `none` | The desk loses access to that doctor's bookings immediately. Patients are unaffected. |
| Doctor deletes their service | All affiliations `ended`; same as leaving everywhere. |

## 10. Privacy, consent and audit

- The doctor's consent text is shown when accepting and when changing the level: what the front desk can see (patient names, phone numbers, times, at this place) and that they can change it any time.
- The privacy policy gets a section on facilities (who sees booking data and why).
- Every affiliation change and every front-desk action is audit logged with actor, doctor, place and level. Facility staff reading a day sheet is logged at the day level.
- Facilities never receive clinical data; there is none (ADR 0007). Messages stay between doctor and patient.

## 11. Migration (expand, then contract; each step ships and can be rolled back)

1. **Expand.** Shared contract accepts both `clinic` and `doctor` for a service kind. New `affiliations` collection and indexes (migration). No behaviour change.
2. **Rename.** A migration changes `units.kind` from `clinic` to `doctor`; the API and console treat `clinic` as an alias of `doctor` for one release. The console route `/clinic` becomes `/doctor`, with a redirect from the old address so bookmarks and the sign-in return links keep working. Labels everywhere change to "Doctor". Existing tests move with it. About 32 source files mention the kind; the work is mechanical and covered by the existing suites.
3. **Add the facility kind** (shown as Hospital / Clinic) with its own route `/facility` (so it never collides with the old `/clinic` address), apply form, approval and profile.
4. **Affiliations**, the doctor's Clinics screen, per-place schedules.
5. **Patient side**: facility pages, search, booking at a chosen place.
6. **Front desk** with `PlaceAccess` and the consent levels.
7. **Contract.** Remove the `clinic` alias after a release with no `clinic` kinds left.

The order matters: the rename (2) is the riskiest and comes first and alone, while there is only one kind of clinic service, so nothing else is in flight.

## 12. API (contract additions, all under existing conventions)

Facility: `POST /console/applications` accepts `kind: facility`; `GET/PUT /console/workspaces/:id/profile` and the profile-change approval work for the facility as for a doctor.
Affiliations: `GET /console/workspaces/:id/affiliations`; `POST /console/workspaces/:id/affiliations` (invite by doctor ID); `POST …/affiliations/:aid/respond` (`accept` or `decline`, by the other side); `POST …/affiliations/:aid/end`; `PATCH …/affiliations/:aid` (doctor: `consent.frontDesk`; facility: `title`, `order`).
Doctor: `GET/PUT /console/workspaces/:id/schedule?placeId=` (the schedule route gains a place; default stays the doctor's own place, so nothing existing breaks).
Front desk: the existing queue and appointment routes, called with the facility workspace and `doctorId`/`placeId`, all through `PlaceAccess`.
Public: `GET /facilities`, `GET /facilities/:slug` (with doctors); the doctor page gains `places`.

## 13. Not built now, designed not to be blocked

Branches managed by one chain account; inviting a doctor who has not registered yet (WhatsApp invite that becomes an affiliation on sign-up); payouts to the facility via `payee`; facility-proposed hours; departments; patient favourites of a clinic; a facility-level support inbox. None needs a schema change to the parts above.

## 14. Tests that gate each step

- Rename: the whole existing suite green, plus a redirect test and a data migration test (idempotent, run twice).
- Affiliations: state machine table test (every transition allowed and refused), duplicate and re-invite rules, only approved parties, rate limit.
- Authorization: matrix of 4 conditions × 4 levels × every queue action, including another place of the same doctor and another doctor of the same facility.
- Publishing: link, end, suspend and restore each produce exactly the listings expected (no stale doctor on a clinic page).
- Search: a facility name finds the facility and its doctors; a solo doctor is found by their clinic's name; accents, case, word-start and Hindi match; special characters like `.*` and `(` are plain text; a hidden or unapproved facility never appears; filters combine with the name.
- Patient: booking at each of two places uses that place's schedule and queue; leaving a clinic keeps existing bookings.
- Browser: facility owner, doctor and receptionist at 390px, English and Hindi.

## 15. Open decisions for the product owner

1. Is `title` ("Consultant physician") worth showing, or is speciality enough?
2. Should the front-desk consent default to `none` or `queue` when a doctor accepts? (Recommended: `none`, the doctor opts in.)
3. What must a facility show to be approved (registration or licence, address proof)? Needs your lawyer's view for hospitals.
4. May a doctor be at the same facility in two places (two branches)? (Recommended: yes, one affiliation per place.)
5. Are reviews shown on the clinic page only as an aggregate (recommended) or listed?
