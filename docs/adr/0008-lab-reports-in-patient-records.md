# 0008. Lab reports are kept in the patient's own Records

- Status: Accepted by the product owner, 2026-11-15. Amends [0007](./0007-no-clinical-data-phase-1.md) for the cases below only. **Live launch still needs the owner's lawyer to confirm the points under "Before going live".**

## Context

ADR 0007 said Doqto stores no report, prescription or other health data until the DPDP Act 2023 review is done. Since then the product has grown two features that hold a patient's health papers:

- **Records**: the patient uploads their own files and can delete them (private storage, only the owner can open them).
- **Lab reports**: a lab uploads a report for a booking and the patient downloads it from the booking.

Patients expected a lab report to appear in Records. The owner's position: storing a user's data is allowed if the user is told why it is stored and who it is shared with, and nothing is shared with anyone for now. Sharing with a doctor, for example by QR code, is a later feature.

## Decision

1. When a lab uploads a report for a booking, Doqto keeps a **copy in that patient's Records** (kind `lab`). A replaced report updates the copy.
2. **Notice before and after.** The lab booking form tells the patient, before they send the request, that a copy will be kept in Records, who can see it, and that they can delete it. Records shows why the files are kept and who sees them. The privacy policy has a section on records and lab reports (English and Hindi).
3. **Nobody else sees it.** The copy is visible only to the patient. Doqto does not share records with doctors, labs, clinics, pharmacies or advertisers, and does not read the files. The lab keeps the report it made on its own booking; that is the lab's record, not a share from Records.
4. **The patient can delete it at any time.** Deleting the copy removes the file and the record from Doqto. It is not re-created if the lab later replaces the report (the booking remembers the choice). The report stays downloadable from the lab booking, which is the lab's service record; the delete message says so.
5. **Account deletion** deletes all records and their files, including these copies.
6. Only reports uploaded **after** this change are copied automatically. Existing reports are not copied in bulk, because that would store health data for people who were not told. A patient can ask for a copy of any report, old or deleted, with **Save a copy in my Records** on the lab booking page; asking overrides the remembered deletion.
7. A copy that cannot be made (the patient is at the 500-record limit, storage fails) never blocks the lab's upload; it is logged without any content.
8. Lab report upload stays behind `LAB_REPORTS_ENABLED` (on in demo, off in live until the points below are confirmed).

## Out of scope

Sharing a record with a doctor (QR code or any other way) is **not** built and nothing is shared today. It needs its own ADR, an explicit choice by the patient each time, and a record of what was shared with whom.

## Before going live (owner and lawyer)

These are not technical and Doqto cannot decide them:

- Whether the notice and policy wording is enough consent for health data under the DPDP Act and its rules, including a consent record the patient can withdraw.
- Where the data may be stored (the privacy policy says the API runs outside India while data is stored in Mumbai; reports are health data).
- How long records are kept and the grievance contact.
- Whether the lab needs to tell the patient anything itself.
- How the rules apply to a patient's own uploads in the existing Records feature, which ADR 0007 did not allow either.

## Consequences

- ADR 0007's rule "no uploads of reports anywhere" no longer holds for Records and lab reports. Everything else in 0007 stands: no diagnosis or treatment fields, no free-text clinical boxes, doctor replies are screened.
- `LAB_REPORTS_ENABLED` is the switch: turn it off and no new copies are made.
- The new `labBookingId` on a record links a copy to its booking. It is used only to avoid duplicates and to remember a deletion.
