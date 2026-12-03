# LB-30 Click-through in a real browser

Date: 2026-12-03. Stack: local `pnpm run dev` (API :4000, web :3000, console :3010), `PROVIDER_MODE=demo`, database `doqto_demo_local`. Demo account reseeded with `pnpm seed:demo-account` before the run.

## Result

**Pass with findings listed.** Owner, manager, bench staff and collector each signed in on desktop and at 360px phone width. Patient lab list, lab profile and signed-in lab bookings were opened on desktop and phone. Nothing blocked the screens from loading. Findings below were not fixed in this pass (none stopped the click-through).

## Accounts used

| Role in the story | Login | Lab permissions |
| --- | --- | --- |
| Owner | `arjun.mehta@doqto.test` / `DemoArjun2026` | Owner of Arjun Diagnostics |
| Manager | `lab.manager` / `LabStaff2026!` | bookings, catalogue, collection, reports |
| Staff (bench) | `lab.bench` / `LabStaff2026!` | catalogue, reports |
| Collector | `lab.collector` / `LabStaff2026!` | collection only |
| Patient | phone `9000000001`, OTP `123456` | patient app |

Staff accounts were created by the owner on the lab Staff screen path (API) for this check; they are not part of the seed script.

## Desktop checklist

| Login | Screens checked | Menu / access |
| --- | --- | --- |
| Owner | Dashboard, Bookings, Catalogue, Collection, Reports, Profile, Settings, Staff, Revenue | Full lab menu |
| Manager | Dashboard; Settings blocked with “You do not have access” | Dashboard, Bookings, Catalogue, Collection, Reports |
| Bench | Dashboard, Reports | Dashboard, Catalogue, Reports |
| Collector | Dashboard, Collection | Dashboard, Collection |
| Patient | `/labs`, `/labs/arjun-diagnostics-bareilly`, `/lab-bookings` after OTP | Labs listed; profile showed tests and booking form; bookings empty state |

## Phone width (360px)

| Login | Checked | Sideways scroll |
| --- | --- | --- |
| Owner | `/lab` dashboard + Open menu | No |
| Manager | `/lab` dashboard | No |
| Bench | `/lab/reports` | No |
| Collector | `/lab/collection` | No |
| Patient | `/labs` (signed in) | No |

## Findings (listed, not fixed)

1. **Console login hydration warning** on `src/components/shell/language-switch.tsx` (React hydration mismatch). Sign-in still works.
2. **Patient web hydration warning** on `src/components/shell/app-footer.tsx` on `/lab-bookings`. Page still works.
3. **Owner default landing** for this demo account is `/admin/authenticator` because the account is also a platform super admin without TOTP set up. Lab screens work when opening `/lab` directly.
4. **Nav flash:** before client membership loads, the lab shell briefly lists every lab nav item, then filters to the allowed set. Not a permission bypass; Settings for a manager still shows the access denied screen.
5. **No live booking in the queue** during this run (empty Bookings / Collection / Reports). Screens and role menus were verified; accept → collect → report was not clicked on a real booking in this pass.

## Evidence notes

- Lab unit: Arjun Diagnostics (`6b107014e551117d2dbce367`), slug `arjun-diagnostics-bareilly`.
- Catalogue showed the seeded tests (CBC, HbA1c, and others).
- Manager denied Settings: “You do not have access to this screen”.
