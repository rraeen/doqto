# 0009. Every review is approved by the Doqto team; clinics cannot moderate

- Status: Accepted, 2026-11-15 (changes TDD 5.2, 5.5 and 5.6)

## Context

TDD 5.5 published most reviews automatically, using a fraud score to hold the risky ones. We want the portal to show only reviews a person at Doqto has looked at. The owner of a clinic or doctor account also has a reason to prefer good reviews, so letting them approve or reject would let them filter out bad ones, which ADR 0008 exists to prevent.

## Decision

- Every new review, and every edit of a published review, goes to `held_for_review`. Nothing is public and nothing counts in a doctor's rating summary until an admin approves it (`POST /platform/reviews/:id/approve`).
- An admin can reject a review with a fixed reason (`POST /platform/reviews/:id/reject`), and can take down a published review that was reported. Every decision is written to the audit log.
- The fraud score still runs. It is a hint shown in the admin queue and still decides `countsInSummary` after approval (under 40 counts). It never publishes anything.
- The patient always sees their own review, in every state, with a plain label and, if rejected, the reason.
- The doctor (the clinic account's owner, for now) sees approved reviews and only a count of those waiting. They can post one public reply per approved review, editable for 48 hours. A reply cannot change a review's visibility, weight or score. The clinic has no approve, reject or hide route.
- No new review state and no migration: `held_for_review` means "waiting for an admin", `hidden` means "rejected".

## Consequences

- Reviews appear more slowly and the admin team has a queue to work. A review waiting longer than a few days should be noticed (the queue is oldest-first within risk).
- The rating summary stays rebuildable from `published` reviews, so no job changed.
- A clinic as its own entity, appeals, and the public transparency page are later work (TDD 5.7).

## When to revisit

If the queue grows faster than the team can clear it, consider auto-approving reviews with a zero score. That needs a new decision and a public note on the transparency page.
