# Doctor reviews: admin approval and doctor reply (design)

Status: draft for approval. Size: project.

## Intent

Patients who completed a visit can review the doctor. A review is public only after a Doqto admin
approves it, so the portal carries moderated reviews. The patient always sees their own review.
The doctor can reply once to an approved review, from the console's Reviews section.

## Goals

- Every new review waits for admin approval before it appears on the doctor profile or counts in
  the rating summary.
- The patient sees their own review in every state, with a clear label (being checked, published,
  not published and why).
- The admin has a queue to approve or reject, with the fraud score as a hint.
- The doctor sees their approved reviews in `/clinic/reviews` and replies there.

## Non-goals (for now)

- The clinic as a separate entity. For now a clinic-type console account IS the doctor
  (`unit-profile.service` already maps one clinic workspace to one `Doctor`). Clinic-level
  reviews, multi-doctor clinics and clinic staff roles come later.
- Clinic approval, rejection or hiding. Admin only.
- Doctor appeals, the public transparency page, nightly cluster detection (stay in TDD 5.5 to 5.7).

## Anti-goals

- No path from the doctor to review visibility or weight. Replying never changes either (ADR 0008,
  TDD 5.6).
- No review text shown to the doctor before approval.
- No clinical detail in replies.

## Approaches

- **A. Reuse existing states (chosen).** New review goes to `held_for_review` (the patient screen
  already says "being checked"). Approve gives `published`. Reject gives `hidden` plus a reason
  code. No new state, no migration.
- B. New `pending_approval` state. More explicit but needs a migration and changes every state
  check; the reason code gives the same clarity.

## Design

### Review lifecycle

| Step | State | Notes |
| --- | --- | --- |
| Submit | `pending_checks` then `held_for_review` | Fraud scorer still runs but only records `fraud.score` and signals. It never publishes. |
| Admin approves | `published` | Sets `publishAt`, `countsInSummary` from the existing rules (latest per patient, low score), queues the summary recompute. |
| Admin rejects | `hidden` | Stores `rejection.reason` (fixed list) and an optional note. Patient sees "not published" and the reason. |
| Patient edits (once, 7 days) | back to `held_for_review` | An edit of an approved review needs re-approval so text cannot be changed after approval. |

The rating summary job already counts only `published` reviews, so approval gating needs no change
there; the change is that nothing becomes `published` except through the admin action.

### Admin

- `GET /admin/reviews?state=held_for_review|reported&cursor=` sorted by fraud score desc, then oldest.
- `POST /admin/reviews/:id/approve`, `POST /admin/reviews/:id/reject { reason, note? }`.
- Reported reviews (existing `report` endpoint) appear in the same queue; admin can hide them.
- Every decision writes to the audit log. Role `admin` only.
- Console screen `/admin/reviews` (currently "Coming soon").

### Doctor (console `/clinic/reviews`)

- `GET /console/reviews` lists the doctor's published reviews, with ratings, text, visit month, reply.
  Plus a count of reviews waiting for approval (no text).
- `PUT /console/reviews/:id/reply { text }`: one reply, max 1000 chars, editable for 48 hours,
  only on `published` reviews. Blocked when the text contains a phone number or the reviewer's
  name; warning about not sharing medical details. The patient is notified once.
- Only the workspace's own doctor's reviews are reachable (e2e test: another doctor gets 404).
- Owner role only for now; a staff "reply to reviews" permission can follow via the CON-16 system.

### Patient (web)

- Existing review form and "my review" view. Add the rejected state with reason, and show the
  doctor's reply on the patient's own review and on the public profile.

### Contract

New in `packages/shared`: `AdminReviewQueueItem`, `RejectReviewRequest`, `RejectionReason`,
`DoctorReviewItem`, `ReplyToReviewRequest`; `MyReview` gains `rejection` and `reply`. Update
`CONTRACT.md` and `endpoints.ts`.

## Constraints

- ADR 0008: reviews and ranking never import payments; doctors cannot hide or reorder reviews.
- ADR 0007: no clinical text anywhere.
- Plain-language UI, English and Hindi strings in both consoles.

## Docs to update

TDD 5.5 (fraud score becomes a hint, not a publisher), TDD 5.6 (reply lives in the console), a new
ADR for admin-only approval, BACKLOG entries.

## Left to the builder

Rejection reason list wording, queue pagination size, exact phone/name detection rules, reply
notification template.

## Calls made without being asked (change if wrong)

- Edit of an approved review returns it to the queue.
- No auto-approval, even for a zero fraud score.
- Reply allowed on published reviews only.
