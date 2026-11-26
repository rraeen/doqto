# Plan: Live status and queue on the patient screens

Status: proposed, not started. Written 2026-11-26 on branch `feature/hospital-clinic-service`.

## 1. What we are building

Two things patients should see, using API routes that already exist:

1. **Doctor live status** on the public doctor page (`/d/<slug>`): is the doctor in, running late, on a break, done, or on leave, with the current token and how many people are waiting. Today this block says "Live status is coming soon" (`doctorPage.liveStatusSoon`, `apps/web/src/components/doctor-page/profile-view.tsx:179`).
2. **My place in the queue** on the patient's own visit: token, now serving, people ahead, estimated wait range, and a delay notice. Today the home screen shows a hard-coded badge: `QUEUE_PREVIEW` maps `confirmed` and `checked_in` to `04` and `in_consult` to `03` (`apps/web/src/components/home/home-dashboard.tsx:70`, rendered at line 212). That number is fake and must go.

Also removed or reworded: the generic "Live doctor status" marketing tile on home (`home.liveTitle`, line 585) stays, since it is a feature pitch, not a data claim.

## 2. What already exists (the API is ready)

| Piece | Where | Notes |
|---|---|---|
| `GET /doctors/:id/status` | `apps/api/src/status/public-status.controller.ts` | Public, no patient data, `Cache-Control: public, s-maxage=15, max-age=15`. Returns `DoctorStatus`. Default `not_started` with `updatedAt: null` when nothing is set today. 404 for an unlisted doctor. |
| `GET /appointments/:id/position` | `apps/api/src/appointments/appointments.controller.ts:116` | Patient (owner) or clinic team. Returns `AppointmentPosition`. |
| Schemas | `packages/shared/src/status.ts`, `clinic-console.ts` | `DoctorStatusSchema`, `AppointmentPositionSchema`, `WaitRangeSchema`. |
| Endpoint paths | `packages/shared/src/endpoints.ts:176` and `:186` | `ENDPOINTS.doctors.status(id)`, `ENDPOINTS.appointments.position(id)`. |
| Wait estimate and polling rule | `packages/shared/CONTRACT.md`, "Queue rules" | Tokens ahead times average consult (EWMA, starts at 8 min), about 20% either side, `null` when seen, cancelled, on leave or done. **Poll every 30 seconds.** |
| Doctor page payload | `DoctorProfile.todayStatus` (`packages/shared/src/doctors.ts:275`) | The profile already carries today's status, so the first paint can use it with no extra request. |

What does **not** exist on the web side:

- No `status` or `position` function in `apps/web/src/lib/api/doctors.ts` or `appointments.ts`.
- No React Query hooks for either.
- No MSW mock handlers for either route (`apps/web/src/mocks/handlers-v1.ts`), so mock mode cannot show them.
- `AppointmentCardData.api` only carries `doctorId`, `clinicId` and `order`; the appointment `id` is on the card itself, which is all `position` needs.

## 3. Decisions (recommended)

**D1. Polling, not websockets or SSE.** The contract already fixes 30 s polling and the API is edge-cached for 15 s. No new infrastructure. Use React Query `refetchInterval: 30_000`, the same pattern as `labs.ts` and `chat.ts`.

**D2. Poll only while it matters.**
- Doctor page: poll only while the tab is visible (`refetchIntervalInBackground: false`, React Query default) and only for today.
- Position: poll only for an appointment that is today and in `confirmed`, `checked_in` or `in_consult`. Stop for `completed`, `cancelled`, `no_show`, and any future day. This keeps request volume low and never shows a stale "next" on a closed visit.

**D3. Server-render first, then hydrate.** `profile-view.tsx` is deliberately a server component with no hooks (it is also used by the mock fallback). Do not turn it into a client component. Add one small client island, `<LiveStatus doctorId initial={p.todayStatus} />`, that renders the server-provided `todayStatus` immediately (good for SEO and no flash) and then polls.

**D4. One presentational mapping, tested in isolation.** A pure module `apps/web/src/lib/live-status.ts` turns `DoctorStatus` and `AppointmentPosition` into view data (tone, label key, wait text, "updated N min ago"). All the branching lives there with unit tests; components stay thin.

**D5. Be honest about staleness.** Show "Updated 2 min ago" from `updatedAt`. If `updatedAt` is `null`, show "Not updated today" and not "Doctor is in". If the last successful poll is older than about 2 minutes (offline, error), dim the card and say "Last updated at HH:MM". Never keep showing a confident status after the data has gone stale. For patients this is the main trust risk.

**D6. Wait time is a range, in plain words.** Render `estimatedWaitMinutes` ({min,max}) as "about 15 to 25 min". Never a single number. Show nothing when it is `null`.

## 4. Open question that needs an answer first

**Multi-place doctors.** `GET /doctors/:id/status` takes only the doctor id and `PublicStatusController` looks up one status per doctor per day, while `DoctorStatus` carries a nullable `clinicId`. Since the recent Hospital / Clinic work (CONTRACT 6.20.1) a doctor can work at several places and the console takes an optional `placeId` for `PUT .../status`.

Questions:
1. Is the status stored per doctor per day, or per doctor per place per day? Read `DoctorStatusService.find` and the `doctorStatus` schema to confirm.
2. If it is per doctor, the doctor page shows a single status even when the doctor is at two clinics today. That may be acceptable (the doctor is in one place at a time), but the card must then say *where* ("In clinic at X", using `clinicId`).
3. If it is per place, the public route needs an optional `placeId` and a CONTRACT bump.

I would settle this in the first hour; it decides whether Phase 1 is web-only or needs a small API change. Until answered, assume per doctor and show the place name from `clinicId` when present.

## 5. Plan

### Phase 0: Confirm and prepare (about half a day)
- Answer the open question in section 4 by reading `apps/api/src/status/doctor-status.service.ts`.
- Check `apps/web/src/lib/api/lazy.ts` pattern; add functions to the existing modules, no new lazy module needed.
- Decide copy with the reviewer for the six `DOCTOR_STATES`: `not_started`, `in_clinic`, `running_late`, `on_break`, `done_for_day`, `on_leave`.

### Phase 1: Data layer (about 0.5 day)
1. `apps/web/src/lib/api/doctors.ts`: add `getDoctorStatus(id, signal)` parsing with `DoctorStatusSchema`.
2. `apps/web/src/lib/api/appointments.ts`: add `getAppointmentPosition(id, signal)` parsing with `AppointmentPositionSchema`.
3. New `apps/web/src/lib/live-status.ts`:
   - `useDoctorStatus(doctorId, initial?)`: `useQuery`, `staleTime: 15_000`, `refetchInterval: 30_000`, `initialData` from `todayStatus` when it is for today, `retry` limited, `placeholderData` kept so a failed poll does not blank the card.
   - `useAppointmentPosition(appointmentId, enabled)`: same, `enabled` only for a live visit today (D2).
   - Pure helpers: `describeDoctorStatus`, `describePosition`, `formatWait`, `isStale`.
4. Mock mode: add `GET /doctors/:id/status` and `GET /appointments/:id/position` to `apps/web/src/mocks/handlers-v1.ts`, driven by a small in-memory state so a demo can step through states (not_started, in_clinic with a growing token, running_late 25 min, on_break, done). Mock `position` must be derived from the same mock appointment so it matches the Appointments page.

### Phase 2: Doctor page live status (about 1 day)
1. New client component `apps/web/src/components/doctor-page/live-status.tsx`:
   - A state badge (tone by state), a headline, "Now serving token N", "N waiting", delay line for `running_late` ("about 25 min late, expected at 10:40" from `etaAt`), the doctor's optional `message`, and "Updated N min ago".
   - `aria-live="polite"` on the changing region and a visible text label for every state (colour is never the only signal).
   - Loading skeleton, and a quiet inline error that keeps the last known data (D5).
2. In `profile-view.tsx` replace the "coming soon" card with `<LiveStatus />`. Keep `profile-view.tsx` server-rendered; pass `p.id` and `p.todayStatus` only.
3. Booking CTA stays the primary action. When the doctor is `on_leave` or `done_for_day`, say so and point to "Book another day" rather than hiding the button.
4. Remove `doctorPage.liveStatusSoon` from `en.ts` and `hi.ts` once unused; add the new keys in both languages (Hindi is shipped, so it is not optional).

### Phase 3: My queue position (about 1 to 1.5 days)
1. New `apps/web/src/components/appointments/queue-position.tsx`: token, "Now serving N", "N people ahead", wait range, delay notice, and a plain "You're next" or "Your turn" state. Hidden when `tokensAhead` and token are `null`.
2. Use it in two places:
   - **Home next-visit card** (`home-dashboard.tsx`): delete `QUEUE_PREVIEW` and the `home.queueNext` badge built on it. Replace with the real badge, shown only when position data exists. Sample or demo visits (no `api`) show nothing rather than a fake number.
   - **Appointment details** (`appointment-details.tsx`): a fuller panel near the visit code, for `checked_in` and `in_consult`.
3. For `confirmed` but not yet checked in, show a helpful pre-queue message ("Show your visit code at the front desk to join the queue") instead of a position, since there is no token until check-in.
4. Respect D2 so closed or future visits make no requests.

### Phase 4: Polish, a11y, performance (about 0.5 day)
- Keep the FE-02 first-load JS budget: the status client island is small, and the API call goes through the existing lazy API pattern.
- Check `docs/perf.md` budget for `/d/[slug]` after the change.
- Reduced motion: no pulsing "live" dot when `prefers-reduced-motion`.
- Check 360 px width, Hindi text length, and dark/neutral card styles used on the page.

### Phase 5: Tests and verification (about 1 day, interleaved)
- Unit (vitest): `live-status.ts` for every state, `null` wait, `updatedAt: null`, stale threshold, range wording, day rollover.
- Component: `LiveStatus` renders server data first, then updates on poll; keeps last data on a failed poll; each state shows its label.
- Existing tests to keep green: `appointments-view.test.ts`, `profile-view.test.ts`, `home` tests, and whichever test mentions `home.queueNext`.
- API e2e: the contract routes are already covered; add nothing unless Phase 0 requires the `placeId` change.
- Manual: run web in mock mode and against the real API; use the console (`apps/console` queue screen) to move a doctor through states and press Next, and watch a patient session follow within 30 s. Test a doctor with no status today, and a patient in a different appointment than the one in consult.

## 6. Risks and edge cases

| Risk | Handling |
|---|---|
| Fake queue number stays somewhere | Delete `QUEUE_PREVIEW`; grep for `queueNext` and `liveStatusSoon` to confirm both are gone. |
| Misleading "doctor is in" when nothing was set today | `updatedAt: null` renders "Not updated today" (D5). |
| Stale data while offline | Keep last data, show "last updated at", dim it. |
| Caching: edge cache 15 s plus poll 30 s means up to about 45 s lag | Acceptable and documented in CONTRACT; say "updated N min ago", not "live to the second". |
| Patient sees another patient's data | `position` is owner-only on the API and `status` is patient-free. No change needed, but never log or put position responses in a shared cache key. Use a per-appointment query key. |
| Day boundary (IST) | The API uses the IST date. The client must not compare against the browser's local date for "today"; reuse the IST helper already used by `appointments-view.ts`. |
| Multi-place doctors | Section 4. |
| Request volume | D2 limits polling to visible tabs and live visits only; edge cache absorbs the doctor-page traffic. |
| Hindi strings missing | Add keys to both `en.ts` and `hi.ts` in the same change; there may be a key-parity test. |

## 7. Files expected to change

New:
- `apps/web/src/lib/live-status.ts` and `live-status.test.ts`
- `apps/web/src/components/doctor-page/live-status.tsx` (+ test)
- `apps/web/src/components/appointments/queue-position.tsx` (+ test)

Edited:
- `apps/web/src/lib/api/doctors.ts`, `apps/web/src/lib/api/appointments.ts`
- `apps/web/src/mocks/handlers-v1.ts` (and `db.ts` if state is kept there)
- `apps/web/src/components/doctor-page/profile-view.tsx`
- `apps/web/src/components/home/home-dashboard.tsx`
- `apps/web/src/components/appointments/appointment-details.tsx`
- `apps/web/src/i18n/messages/en.ts` and `hi.ts`
- `docs/status/FE.md` (record what shipped)

Not touched unless Phase 0 says so: `apps/api/**`, `packages/shared/**`.

## 8. Estimate and order

About 4 to 5 working days for one developer, in this order: Phase 0, 1, 2 (visible win, ships on its own), then 3, 4, 5. Phase 2 can be merged first behind no flag because it replaces a placeholder; Phase 3 should be merged only when the fake `04` is removed in the same change.

## 9. Definition of done

- No hard-coded queue number or "coming soon" text remains on patient screens.
- Doctor page shows the real state, token, waiting count, delay and "updated" time for all six states, in English and Hindi.
- A patient with a checked-in visit sees their real token, people ahead and wait range, updating within 30 s of the clinic pressing Next.
- Stale and unknown data is labelled as such.
- Unit and component tests pass; typecheck and lint clean; manual run against the real API done with the console driving the queue.
- `docs/status/FE.md` updated.
