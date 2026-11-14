# 0009. Doctor and facility are separate services, linked by an affiliation

- Status: Accepted, 2026-11-15 (the product owner asked to start building). [Design](../plans/clinics-and-doctors-design.md).
- Progress: step 2 (the rename to `doctor`) is built; see "Rolling back the rename" below.

## Context

The console's "Clinic" service is really one doctor with one practice. Real clinics have several doctors, doctors work at more than one place, and receptionists run the day for several doctors. The booking engine is already keyed by (doctor, place, day); what is missing is identity, linking, delegated access and the screens. A shortcut (let a clinic account own several doctor profiles) would blur who is verified, who consents and who owns patient data.

## Decision

1. Keep the **doctor service** as it is, and rename its internal kind from `clinic` to `doctor`.
2. Add a separate **facility service** (kind `facility`, shown to people as **Hospital / Clinic**) that applies, is verified, and owns one or more places.
3. Link them with an **affiliation** the doctor accepts, that either side can end, and that carries the doctor's consent for what the facility's front desk may do (`none`, `view`, `queue`, `manage`).
4. Bookings, queue, chat and reviews stay with the doctor, tagged with the place. Front-desk access is a delegation scoped to one place, checked in one `PlaceAccess` service. Chat, earnings and anything clinical are never delegated.
5. Public listings are derived from affiliations, never edited by hand.
6. Migrate by expand and contract: contract change and collection first, then the rename alone, then facilities, affiliations, the patient side and the front desk.

## Alternatives considered

- **A clinic owns and edits doctor profiles.** Fast to demo, but verification and consent become unclear, a doctor who leaves takes no data with them, and it cannot support a doctor at two clinics. Rejected.
- **Keep one service and add a list of doctors to it.** Every screen already assumes one doctor; this multiplies the hacks the design avoids. Rejected.
- **Reuse the kind name `clinic` for the facility.** It collides with the old routes and tests during the rename. A new kind `facility` avoids a window in which `/clinic` means two things.

## Consequences

- The rename is the riskiest step and ships alone first.
- The unique (organization, kind) index becomes partial so an owner can run several facilities.
- New audit entries and a privacy policy section cover front-desk access to booking data.
- Payouts are not designed; the affiliation reserves `payee` so adding them later needs no schema change.

## Rolling back the rename

The rename is one data change and one release of code. To go back: deploy the previous API and console, then run once against the database `db.units.updateMany({ kind: 'doctor' }, { $set: { kind: 'clinic' } })`. Deploy order going forward: API first (it accepts the old name `clinic` in requests and answers `doctor`), then the console. A console from before the rename cannot read `doctor` and must be restarted after the API runs the migration `0017-rename-clinic-units-to-doctor`.
