# Admin team, roles, areas and delivery handover: plan

Status: proposal, 2026-11-29. What is built is listed under Progress. Decisions needed are in section 8.

## Progress (2026-11-29)

- Built and tested: DL-01, DL-02 and DL-03 (handover stored, phone numbers rejected, shown to support with time and rider name, and the patient sees the name only).
- Phase 2 built: TM-01 to TM-06 (eight roles open the admin area, invite link, role and scope edits, disable with hand-over of open work, the who-can-do-what matrix, and one named permission on every /platform route).
- Phase 3 built: ZN-01 to ZN-08 and AN-02. Zones, shop-to-zone link, scope on a person, and scoped requests, reviews, orders, money and the zone queue.
- Phase 3 closing fixes (same day): order actions (cancel, deliver, out for delivery, unlock, COD refund), disputes, statement generation and the admin pharmacy routes were not checking scope, so a person limited to one zone could act on another zone's records by id. They now return the same 404 as a missing record. A limited person is also never widened to everyone when the scope service is missing (it fails closed). Tests: `pharmacy-scope-isolation.spec.ts` (20 cases).
- Not done: a manual click-through of a zone-limited login in a real browser, and running the API e2e suite.

## 1. The problem in one paragraph

Today there is one admin role (`platformRole: 'admin'`). Anyone with it sees everything: every order,
every payment, every application. That works for one founder, not for a team. As order volume grows
you need employees who each see only their own work: a delivery person sees only the orders they
deliver, a reviewer only the applications or reviews in their city, finance only the money screens.
Also, when a delivery is made there is nowhere to record who actually received it.

## 2. What exists today (checked in the code)

| Area | Today |
| --- | --- |
| Admin access | One role, `admin`. `PlatformAuthGuard` ([platform-auth.guard.ts](../../apps/api/src/console-auth/platform-auth.guard.ts)) checks it in the database on every request, so removing it takes effect at once. |
| Who did an action | Recorded by account id: `deliveryStaffId`, `cod.collectedBy`, audit log. So the data already knows the person; there is just no way to limit what they see. |
| Delivery | Queue of dispatched orders, "out for delivery", then "delivered" with the patient's OTP and (for cash orders) the exact cash. No "received by". |
| Admin screens | Requests, profile changes, doctors, clinics, labs, pharmacies, pharmacy orders, disputes, settlements, cash, delivery fees, reviews, payments, audit. |
| Planned but not built | [console-and-partner-platform-plan.md](console-and-partner-platform-plan.md) lists admin roles `super_admin`, `verifier`, `support`, `finance`, `moderator`, `analyst`. This plan builds on that. |

## 3. Features to build

### A. Delivery handover details (small, do first)

When the delivery person marks an order delivered, they can optionally record:

- **Received by**: free text name (for example "Ramesh, neighbour").
- **Relation**: a short list: patient, family, neighbour, security or reception, other.
- **Note**: one line (for example "left with the guard, flat 4B").

Rules: all optional, the OTP stays the real proof of delivery, text length limited, no phone numbers.
Medicine names are not rejected (that would need a medicine list). Shown on the order timeline for support and finance; the patient sees "Delivered, received by
Ramesh". Stored on the order next to `deliveredAt`. Later, optionally, a photo.

### B. Admin team and roles

A new **Admin → Team** screen where a super admin invites an employee (email or phone), picks a **role**,
picks a **scope** (which areas or shops), and can disable them at any time.

| Role | Can do | Cannot see |
| --- | --- | --- |
| `super_admin` | Everything, manages the team, settings | n/a (needs authenticator code) |
| `verifier` | Registration requests, profile changes, doctors, clinics, labs, pharmacies in scope | Orders, payments |
| `moderator` | Patient reviews (approve, reject, reported), clinic and doctor review queues in scope | Orders, payments, applications |
| `dispatcher` | Delivery queue of their zones: see dispatched orders, assign them to a delivery person | Payments, ledger, patient history |
| `delivery` | Only **their assigned orders** ("My deliveries"): address, phone, OTP entry, cash to collect, handover details | Everything else |
| `support` | Orders and disputes in scope: search, timeline, force-cancel with reason, unlock OTP; patient phone shown | Settlements, bank details |
| `finance` | Settlements, cash deposits, delivery fees, payments, ledger | Patient addresses, order items |
| `analyst` | Read-only dashboards with totals only | Names, phones, addresses |

### C. Scope: assigned by shop or by area

- **Area = a zone.** Create **zones** (name plus a list of PIN codes, for example "Bareilly Civil Lines" = 243001, 243005).
  Delivery is already priced and limited by PIN code, so this matches how the business works. A shop belongs to the
  zone of its PIN code (admin can override).
- A team member's scope is one of: **all**, **a list of zones**, or **a list of shops**. A person can have several.
- Applications and reviews for clinics and doctors use the **city / zone** of the clinic or doctor.
- The rule is applied by the server in every query, not by hiding buttons: a staff member outside the scope gets nothing,
  and a direct link to an order outside their scope returns "not found".

### D. Order work split across many places

With many orders from different areas, work is split like this:

1. **Zone queue.** The delivery queue shows only the zone(s) of the person looking at it, oldest first.
2. **Dispatcher assigns** an order to a delivery person (or the delivery person **claims** it from their zone queue, your choice, see section 8).
3. **My deliveries** (mobile friendly, because delivery staff use phones): their orders, sorted by area, one tap for
   call, map, OTP, cash, handover details.
4. **Handover** (feature A), then cash goes to the existing cash deposit flow, where `finance` reconciles per person.
5. **End of day:** per delivery person: orders delivered, cash collected, cash deposited, difference.

### E. Protecting data

- Roles are **permissions**, for example `orders.read`, `orders.deliver`, `payments.read`, `team.manage`. Each admin route checks one
  permission and applies the scope filter. Nothing trusts a role name directly.
- **Masking:** analysts see no personal data; finance sees amounts, not addresses; delivery sees the address and phone only for their assigned orders and only until delivered (plus a short window).
- **Audit:** every admin action already goes to the audit log; add "who viewed a patient phone or address" for support and delivery.
- **Security for staff accounts:** authenticator code for `super_admin` and `finance`, short sessions, one person one login, disable
  takes effect on the next request (already true today).
- **Offboarding:** disabling a person, and re-assigning their open orders to someone else, in one step.

## 4. Data model (additions)

```text
accounts.platformRole   'admin' becomes one of the roles above ('admin' is kept and means super_admin)
accounts.platformScope  { mode: 'all' | 'zones' | 'shops', zoneIds?: ObjectId[], shopUnitIds?: ObjectId[] }
zones                   { _id, name, city, pincodes: string[], active }
pharmacyShops.zoneId    derived from pincode, editable by admin
orders.deliveredTo      { name?, relation?, note? }                      (feature A)
orders.assignedTo       ObjectId (account)  and  orders.assignedAt       (feature D)
teamInvites             { identifier, role, scope, token, expiresAt }
```

All additive: existing data keeps working, and existing admins become `super_admin` automatically.

## 5. How the admin pages change

- The sidebar shows only the pages the person's permissions allow (server still enforces).
- New pages: **Team** (list, invite, edit role and scope, disable), **Zones** (create, edit PIN codes, see shops in each),
  **My deliveries** (delivery role), **Dispatch** (dispatcher: assign orders).
- Existing pages (orders, requests, reviews, cash) gain the scope filter and a "zone" filter for people with several zones.
- **Dashboard** is per role: a delivery person sees today's deliveries, a verifier sees pending requests in their city, finance sees today's cash.

## 6. Phases

| Phase | What | Why this order |
| --- | --- | --- |
| 1 | Feature A: delivery handover fields (API, admin delivery screen, timeline, patient order page, tests) | Small, no new roles, immediately useful. |
| 2 | Roles and permissions: permission guard on all `/platform/*` routes, role field, role-aware sidebar, Team screen with invite and disable; existing admin becomes `super_admin` | Foundation for everything else. Without it scope cannot be enforced. |
| 3 | Zones and scope: zones screen, shop to zone link, scope filter in orders, requests and reviews queries; tests that a staff member outside scope sees nothing | The "area wise" requirement. |
| 4 | Delivery workflow: dispatcher assigns or delivery claims, My deliveries (mobile), assignment history, re-assign on offboarding | Handles many orders in many places. |
| 5 | Hardening: authenticator for sensitive roles, masking rules, "viewed address" audit, per-person cash report | Needed before real employees use it. |

Each phase ends with: API permission tests (every role is allowed or gets 403), scope tests (staff in zone A cannot read zone B),
audit assertions, and one browser run per role.

## 7. What this does not include yet

Route optimisation and live rider tracking, rider payroll or incentives, delivery photo proof (later), WhatsApp
notifications to the delivery staff, a separate rider mobile app (the first version is a mobile web page).

## 8. Decisions needed

1. **Who assigns delivery:** a dispatcher assigns each order, or the delivery person claims from their zone queue? (Claiming is faster to start; assigning gives more control.)
2. **Area size:** is a zone a list of PIN codes (recommended), or a whole city?
3. **One person, several roles?** For example a verifier who is also a moderator. (Recommended: yes, a person can hold several roles.)
4. **Who is the first super admin** and should the authenticator code be required from day one?
5. **Should the patient see who received the order** ("received by Ramesh")? (Recommended: yes, name only.)
6. **Clinic and doctor reviews:** scope by city of the clinic, or by assigned list of clinics?
