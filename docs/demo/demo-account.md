# Demo account (Dr. Arjun Mehta)

One login that opens every part of Doqto, with real data in the local demo database `doqto_demo_local`
(never touch other databases on the same Mongo server).

## Login

| Where | Sign in with |
| --- | --- |
| Patient app (web, port 3000) | Phone `+919000000001`, OTP `123456` (demo OTP) |
| Console and admin (port 3010) | Email `arjun.mehta@doqto.test`, password `DemoArjun2026` (phone `+919000000001` also works) |

- Name: Dr. Arjun Mehta. Organization: Arjun Mehta Care (owner of all four services).
- Patient app roles: patient, doctor, clinic_staff, admin. Console account has the Doqto team role `admin`,
  so the same login opens the admin area.
- Services (all approved through the real review flow): doctor (listed in search), clinic `Arjun Mehta Clinic`
  (doctor linked, weekly schedule), lab `Arjun Diagnostics` (10 tests, 4 categories), pharmacy `Arjun Medical Store`
  (Bareilly 243001, open 9:00 to 21:00 every day, delivery to 243001, pickup and COD on, commission 0,
  8 categories, 41 products incl. Paracetamol 500, one prescription-only and one out-of-stock item).
- Platform delivery fee slabs: up to 3 km Rs 20, up to 6 km Rs 40, up to 10 km Rs 60.
- Patient activity: one saved address (Bareilly 243001, with pin), one completed past appointment, one delivered
  COD pharmacy order with ledger and invoice.
- Note: the API also creates the `ADMIN_EMAIL` account from `.env` at start (separate from this login).

## URLs

- Patient app: http://localhost:3000
- Console (doctor, clinic, lab, pharmacy): http://localhost:3010 (choose the service in the workspace switcher)
- Admin: http://localhost:3010/admin (same console app, signed in with the account above)

## One sign-in per role

Sign in on the console as each team role and open only the screens that role is allowed to see. A delivery person should be checked at 360px width on My deliveries: cards stack, and there is no sideways table. Super admin and finance are asked for an authenticator code after they finish setup at `/admin/authenticator`. A lost device is reset from Team by a different super admin. Audit log filters phone and address views by person and by day. An idle team session of more than 30 minutes (unless the security setting says otherwise) must sign in again.
- API: http://localhost:4000

## Switches to see real data instead of mocks

API (`.env` at the repo root): `PROVIDER_MODE=demo`, `MONGODB_DB_NAME=doqto_demo_local`, `PHARMACY_ENABLED=true`,
port 4000.

Web app: `NEXT_PUBLIC_API_MOCKS=false` (and `NEXT_PUBLIC_PHARMACY_ENABLED=true` for the pharmacy screens).

Console: `NEXT_PUBLIC_PHARMACY_ENABLED=true`, `NEXT_PUBLIC_PHARMACY_API=true`, and `=real` for each of
`NEXT_PUBLIC_PHARMACY_ALERTS_API`, `_CASH_API`, `_CATEGORIES_API`, `_DELIVERY_API`, `_DELIVERY_FEES_API`,
`_DISPUTES_API`, `_ORDERS_API`, `_PRODUCTS_API`, `_REVENUE_API`, `_SETTLEMENTS_API`, `_STOCK_API`
(each in `apps/console/src/lib/api/pharmacy-*.ts`). Restart the Next dev server after changing them.

## Reseed (backup, wipe, seed)

1. Back up: export every collection of `doqto_demo_local` to JSON (one file per collection) outside the repo.
2. Wipe: only after checking `PROVIDER_MODE=demo` and the database name `doqto_demo_local`, run `deleteMany({})` on
   every collection (keep collections and indexes; never drop the database).
3. Seed: from `apps/api` run `pnpm seed:demo-account`. It refuses unless the mode is demo and the database name
   starts with `doqto_demo`. Running it again changes nothing.

Not seeded (needs a running server or gateway): online payments, WhatsApp/SMS delivery, uploaded files (photos,
lab reports, licence documents).
