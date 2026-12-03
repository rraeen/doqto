# AD-08 Browser check of the admin console

Date: 2026-12-04. Stack: `pnpm journey` (`e2e/stack.mjs`), production builds on localhost (API 4100, web 3100,
console 3110), `PROVIDER_MODE=demo`, throwaway in-memory MongoDB on 127.0.0.1. No remote database or real secrets.
Browser: Playwright Chromium, desktop 1280x800 and phone 360x780. English only.

## Result

**Passed after fixes.** Last full run: 10 of 10 browser tests passed (9 admin in
`e2e/tests/admin-console.spec.ts`, 1 lab journey). Larger findings below are not fixed.

Run again with `pnpm journey`. Screenshots and `results.json` go to `JOURNEY_SHOTS_DIR`
(default: `doqto-admin-shots` in the system temp folder), outside the repository.

## Passed

| Check | What was done |
| --- | --- |
| Authenticator (super admin) | Set up on first sign-in, signed out, signed in again; a wrong code is refused, the right one works |
| Team invite | A support and a delivery person invited on Team, each accepted on a phone with name and password |
| Zone-limited person | Support limited to a Delhi zone sees only the Delhi doctor; no Bareilly clinic, booking or lab booking; provider and order totals cover Delhi only; a Bareilly doctor and booking answer 404; Payments says not allowed |
| Delivery person | Lands on My deliveries; sees the assigned order at 360px; the menu has only that page; the doctors API answers 403 |
| Suspend and restore | A doctor suspended with a reason leaves public search; restore brings them back |
| Booking cancel | An upcoming paid booking cancelled with a reason; the fee is refunded in full |
| Settings save | Support phone and email saved with a reason, kept after reload, shown in history |
| Dashboard totals | The four provider cards match the API; doctors and clinics also match their lists |
| Every screen | No console error, failed API call, error message or page-wide sideways scroll, at both widths |

Screens opened: dashboard, team, requests, profile changes, doctors, clinics, labs, pharmacies, zones, bookings,
lab bookings, lab problems, lab numbers, reviews, pharmacy deliveries, delivery sheet (empty and with one order),
dispatch, my deliveries, pharmacy disputes, payments, pharmacy settlements, lab fees, lab settlements, cash,
delivery fees, notifications, audit, settings, authenticator. Detail pages: request, doctor, clinic, lab, pharmacy,
booking, lab booking, lab problem, payment, pharmacy order.

Screenshots were looked at as contact sheets. Wide tables on a phone (zones, dispatch, cash, lab numbers, pharmacies,
dashboard totals) scroll sideways inside their own box, so right-hand columns are off screen until scrolled.

## Found and fixed (each with a unit test)

1. **Zone leak:** "Orders by day" on the dashboard counted every shop's orders and revenue for a zone-limited person.
   `GET /platform/reports/totals` now applies the person's scope.
2. **Delivery sheet crashed** in a production build: the server page called a function from a client module.
3. Dashboard asked for registration requests for roles that may not read them (403 and console error, for example support).
4. A delivery person landed on a "Not allowed" dashboard after sign-in; they now land on My deliveries. Opening
   `/admin` by hand still says "Not allowed".
5. Phone width: the dashboard, pharmacy list, pharmacy detail and pharmacy disputes pages scrolled sideways.

Test harness: `pnpm journey` did not start (`LAB_INVOICES_ENABLED` was blank). `stack.mjs` now sets it, adds a
separate team admin for this check and points the console's pharmacy screens at the real API (they were mocks).

## Found, not fixed

1. **Zones made after a shop do not take the shop in.** The shop's zone is stored only when the shop is saved. The
   zone list counts the shop by PIN code, while "Shops with no zone", the dashboard warning and "Orders by zone" call
   it "No zone". Needs a decision: assign on zone create, edit and delete, or work it out when read.
2. The authenticator page, once set up, still shows only the start button; pressing it cannot succeed.
3. Text: "1 shops have no zone", "1 orders" on the delivery sheet, and the setup start button is labelled just
   "Authenticator". Team roles show as raw keys (`super_admin`).
4. Outside this story, seen while running checks: the API unit test "the submission pack in infra/whatsapp is up to
   date" fails (1 of 1991; the other 1990 pass), and ESLint reports `prefer-const` in `apps/console/src/lib/qr-svg.ts`.
   Neither file area was changed here.

## Not checked

- Hindi screens.
- Detail pages with no record in the demo data: pharmacy settlement, profile change, pharmacy dispute. Lab settlement
  statements (none could be made: demo lab bookings are pay-at-lab).
- Actions: payment refund retry, notification retry (no failed or owed rows), clinic suspend, lab and test hide, lab
  fee and commission changes, closing a lab problem, reviews, zone edit and delete, dispatch from the screen (assigned
  through the API), delivery pick-up and completion with the code, cash deposit, authenticator recovery and reset.
- Zone-limited and delivery logins in other roles than support and delivery; finance's authenticator.
- API end-to-end tests (`pnpm test:e2e`) were not run. Console unit tests: 423 of 423 passed.
- Real phones, other browsers, and live providers.
