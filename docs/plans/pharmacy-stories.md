# Pharmacy module: stories for parallel work

**Date:** 2026-11-26. **Status:** proposal. Companion to [pharmacy-module-plan.md](./pharmacy-module-plan.md), which explains the product, rules and data model. This file only cuts that plan into stories people can take at the same time.

Size: **S** up to half a day, **M** about one day, **L** about two days. Anything bigger was split.

## 0. Owner decisions (PH-00 answered 2026-11-26) and what changes

D1 one shop per cart, D2 shop-owned products, D5 commission per shop with a 0% default, and D6 pilot city are as planned. **D3 and D4 change stories:**

| Story | Change |
| --- | --- |
| PH-22 | Shop roles are owner, manager, pharmacist. **No shop "delivery" role.** |
| PH-50 | Shop: `pack`, then `dispatch` = mark ready for Doqto delivery (no rider assignment by the shop). **Doqto delivery staff** (platform side): pick up, out for delivery, `deliver` with the OTP (hash, 5 attempts, single use). `ready` and `picked-up` only if shop pickup stays (open point). |
| PH-52 | Shop console dispatch board covers pack and mark-dispatched only. The delivery view (my deliveries, OTP entry) moves to the **admin console** for Doqto delivery staff. |
| PH-53 | The delivery person shown to the patient is Doqto staff, with Doqto's number. |
| PH-55 | Admin also gets a delivery queue (dispatched orders to pick up and deliver). |
| PH-44 | Money is collected by Doqto only. COD is **off** until the open point is answered. |
| PH-62 | A shop's settlement includes only **delivered** orders; refunds after settlement deduct on the next statement. |
| PH-64 | Commission is per shop, **default 0%**, history kept. |
| PH-13, PH-18 (built) | `codEnabled` and pickup settings exist; keep them but treat COD as unavailable to patients until decided. |

**Round 2 decisions (2026-11-29), new stories PH-100 to PH-102:** PH-100 distance-based delivery fee set by admin; PH-101 cash on delivery collected by Doqto staff (cash reconciliation screen, settlement after deposit); PH-102 shop pickup (ready and picked-up with a pickup code, auto-cancel after the pickup window). They replace the earlier "COD off" and "pickup pending" notes in the table above.

## 1. Lanes and what each lane owns

Same collision rule as `BACKLOG.md`: write only inside your lane's folders. To change another lane's files, ask its owner.

| Lane | Who | Owns (only this lane writes here) |
| --- | --- | --- |
| **BE** | Backend developer(s) | `apps/api/src/pharmacy/**`, small hooks in `apps/api/src/console-auth/**` and `apps/api/src/payments/**`, **and `packages/shared/src/pharmacy*.ts`** (the contract) |
| **CON** | Console developer(s) | `apps/console/src/app/(app)/pharmacy/**`, `apps/console/src/app/(app)/admin/pharmacies/**`, `apps/console/src/components/pharmacy/**` |
| **WEB** | Patient-app developer(s) | `apps/web/src/app/(patient)/pharmacy/**`, `apps/web/src/components/pharmacy/**`, `apps/web/src/lib/api/pharmacy*.ts`, `apps/web/src/mocks/handlers-pharmacy.ts`, `apps/web/src/i18n/messages/*` (pharmacy keys) |
| **INT** | Integration / infra | `apps/api/src/integrations/**`, config files, `.env.example`, ESLint rules, CI |
| **RD** | Review and docs | `docs/**`, legal copy, ADRs, review notes |

Two developers can share a lane when their stories touch different files (for example PH-18 and PH-19).

## 2. How to work in parallel

1. **Contract first.** Each phase begins with one BE contract story (PH-10, 30, 40). It is small and merges within a day. After that **CON and WEB never wait for the API**: they build against the contract types and **MSW mock handlers** (WEB) or a mock client (CON), then switch to the real API when the BE story lands.
2. **One story, one branch, one PR**, named `pharmacy/PH-xx-short-name`. Merge to `feature/pharmacy`, not to `main`.
3. **Everything behind `PHARMACY_ENABLED`** (PH-02). Nothing is visible in live until the owner flips it.
4. **Definition of Done** (every story): TypeScript strict, no `any`, unit tests for logic, DTOs validated with whitelist, server checks workspace membership and permission on every console route, no patient data in logs, English and Hindi copy for every visible string, Swagger and `CONTRACT.md` updated for API changes, `pnpm typecheck`, lint and tests pass.
5. **Mock-first rule for WEB and CON:** a screen story is Done only when it works against the mock **and** a smoke check passes against the real API once the matching BE story is merged (tracked as a checkbox on the story).

## 3. Dependency map

```
PH-00 ─► PH-01 ─► (live launch only)
PH-02 ─────────────────────────────────────────────── gates all UI

PH-10 contract v1 ─┬─► BE: 11,12,13,14,15,16,17 ─┐
                   ├─► CON: 18,19,20,21,22 (mock) ┤──► Phase 1 done
                   └─► RD/CON: 23                 ┘
PH-30 contract v2 ─┬─► BE: 31,32,33 ──────────────┐
                   └─► WEB: 34 ► 35,36,37 (mock) ─┴──► Phase 2 done
PH-40 contract v3 ─┬─► BE: 41,43,44,45,46 ────────┐
                   ├─► WEB: 42,48,49 (mock)        ├──► Phase 3 done
                   └─► CON: 47 (mock) ─────────────┘
PH-50..55 (Phase 4) ─► PH-60..65 (Phase 5)
```

Phase 2 can start as soon as PH-10 and PH-30 are merged; it does not need Phase 1's screens, only seed data (PH-11 includes a demo seed). Phase 3 needs PH-33 (cart) for checkout.

## 4. Phase 0: Decisions and clearance

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-00** | **Decide D1 to D6** (plan section 4) | Owner | none | S | **Done 2026-11-26**: answers are in the plan; commission is a per-shop percentage, default 0% |
| **PH-01** | **Legal note and ADR 0011 "Pharmacy ordering"** | RD | PH-00 | M | ADR lists: OTC-only rule, blocked schedules, licence and pharmacist checks, return policy, data kept; PRD "does not ship pharmacy" line updated; **required before the flag is turned on in live, not before coding** |
| **PH-02** | **`PHARMACY_ENABLED` flag** | INT | none | S | Flag in config and `.env.example`; API pharmacy routes return 404 when off; console and web hide the pharmacy menu when off; on in demo, off in live; startup test proves live default is off |

## 5. Phase 1: Shop setup and catalogue (console)

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-10** | **Contract v1: shop, category, product, stock** | BE | none | M | `packages/shared/src/pharmacy.ts` has Zod schemas and types for shop profile, delivery settings, category, product (all fields in plan section 7), stock adjustment; endpoint paths for console routes in `endpoints.ts`; `CONTRACT_VERSION` bumped; `CONTRACT.md` lists each route with errors; money in paise |
| **PH-11** | **Schemas, indexes, demo seed** | BE | PH-10 | M | Mongoose schemas for `pharmacyShops`, `pharmacyCategories`, `pharmacyProducts`, `stockMovements` with the indexes from plan section 7; `pnpm seed:pharmacy` creates one demo pharmacy with 8 categories and 40 products; index test passes |
| **PH-12** | **Publish an approved pharmacy** | BE | PH-11 | M | `unit-publishing.service.ts` no longer returns early for `pharmacy`: approval creates the `pharmacyShops` record (slug unique, location from the unit address); un-publish on suspend; unit test for approve, re-approve, suspend |
| **PH-13** | **Shop profile and delivery settings API** | BE | PH-11 | M | `GET/PUT console/workspaces/:id/pharmacy/shop`; fields: hours, pincodes or radius, fee, free-above, minimum, eta, pickup, COD, open/closed; validation (radius > 0, hours not overlapping); non-member gets 403 |
| **PH-14** | **Categories API** | BE | PH-11 | S | CRUD and reorder; default 8 categories created on publish; deleting a category with products is blocked with a clear error |
| **PH-15** | **Products API** | BE | PH-11, PH-14 | L | CRUD, list with search and filters and cursor paging; `pricePaise <= mrpPaise` enforced; up to 5 images via `StorageProvider` (type and size checked); **restricted-drug keyword block** (Schedule H/H1/X list in one config file) rejects with a clear message; `prescriptionRequired` stored; unit tests for each rule |
| **PH-16** | **Stock adjust and movements** | BE | PH-15 | M | `POST products/:id/stock` with delta and reason; writes `stockMovements`; stock never below 0; history endpoint; auto flag `outOfStock` at 0 |
| **PH-17** | **CSV import** | BE | PH-15 | M | Template download; upload parses up to 1,000 rows; returns per-row errors; valid rows are imported, invalid skipped; re-import updates by SKU, no duplicates |
| **PH-18** | **Console: shop profile and delivery screens** | CON | PH-10 | M | Replaces `PlannedScreen` in `pharmacy/profile` and `pharmacy/settings`; forms with validation; open/closed toggle; works on mock and real API |
| **PH-19** | **Console: categories screen** | CON | PH-10 | S | List, add, rename, reorder (drag or arrows), hide; empty and error states |
| **PH-20** | **Console: products list and form** | CON | PH-10 | L | Table with search, category filter, status filter; product form with image upload, MRP/price/GST, Rx flag, stock; low-stock badge; keyboard-usable |
| **PH-21** | **Console: stock adjust and CSV import UI** | CON | PH-10, PH-20 | M | Stock dialog with reason; movement history; import wizard: download template, upload, preview, per-row error list, confirm |
| **PH-22** | **Pharmacy staff roles** | BE + CON | PH-10 | M | Roles owner, manager, pharmacist, delivery from plan section 5.1 added to permissions; API guard per route; console hides menus the role lacks **and** API returns 403; test for each role against each route group |
| **PH-23** | **Admin: review pharmacy, take down product** | BE + CON | PH-12, PH-15 | M | Application review shows drug licence and pharmacist registration; approve/return works; admin can hide any product with a reason, shop is notified |

## 6. Phase 2: Patient browsing and cart

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-30** | **Contract v2: public browse and cart** | BE | PH-10 | S | Schemas for public shop card, shop page, product card, product detail, search query, cart (items, per-line price and availability, bill breakdown); endpoint paths; version bump |
| **PH-31** | **Public shops API** | BE | PH-12, PH-30 | M | `GET /pharmacies?city=&near=&q=` sorted by distance, only published, open or closed flag, delivery fee and eta; `GET /pharmacies/:slug`; **ranking uses distance and availability only; no commission or payment field in its input type** (ADR 0008); unit test for that |
| **PH-32** | **Public products API** | BE | PH-15, PH-30 | M | List by shop with category, text search (name, brand, generic), in-stock filter, cursor paging; detail by id; hidden and inactive products never returned; Rx products flagged |
| **PH-33** | **Cart API** | BE | PH-32 | M | `GET/PUT/DELETE /me/pharmacy-cart`, add/update/remove item; one shop per cart (adding from another returns a conflict that the client can resolve with `replace=true`); each read re-checks price and stock and marks unavailable lines; totals calculated on the server |
| **PH-34** | **Web: API client, hooks, MSW mocks, i18n keys** | WEB | PH-30 | M | `lib/api/pharmacy.ts`, React Query hooks, `mocks/handlers-pharmacy.ts` for every Phase 2 route with realistic data; English and Hindi keys; no screens yet |
| **PH-35** | **Web: Pharmacy home and shop page** | WEB | PH-34 | L | `/pharmacy` nearby shops with open/closed, distance, fee; category tiles; `/pharmacy/[slug]` with product grid and category filter; loading, empty, error states; flag-gated nav entry |
| **PH-36** | **Web: search and product page** | WEB | PH-34 | M | Search with debounce and filters; product page with images, price vs MRP, availability; "Prescription needed" notice and no add button for Rx items |
| **PH-37** | **Web: cart** | WEB | PH-34 | M | Cart drawer and page; quantity and remove; "replace cart" prompt when switching shop; unavailable lines clearly marked; bill breakdown; checkout button disabled until valid |

## 7. Phase 3: Checkout, payment, order handling

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-40** | **Contract v3: addresses, orders, statuses** | BE | PH-30 | M | `PHARMACY_ORDER_STATUSES`, `canTransition(from, to, actor)` table, order, checkout request, order list and detail, address schemas, error codes (`OUT_OF_STOCK`, `PRICE_CHANGED`, `NOT_SERVICEABLE`, `BELOW_MINIMUM`, `SHOP_CLOSED`); table test covers every allowed and forbidden move |
| **PH-41** | **Addresses API** | BE | PH-40 | S | CRUD under `/me/addresses`, one default, pincode format check, patient sees only their own |
| **PH-42** | **Web: address book** | WEB | PH-40 | M | List, add, edit, delete, set default; reusable picker for checkout |
| **PH-43** | **Checkout and order creation** | BE | PH-33, PH-40, PH-41 | L | `POST /me/pharmacy-orders`: recomputes everything on the server (client totals ignored), checks serviceability, minimum, shop open, stock; **atomic stock decrement**; price and address snapshots; idempotency key; returns `PRICE_CHANGED` with the new total instead of charging; concurrent-last-unit test: exactly one succeeds |
| **PH-44** | **Order payment** | BE | PH-43 | L | Online: create gateway order, verify, webhook, idempotent on payment id; COD: order goes straight to `placed`; failure and retry paths; refund helper used by reject, cancel, expiry; works with the demo provider; reconcile case: payment captured but order missing is found by gateway order id |
| **PH-45** | **Expiry jobs** | BE | PH-43 | M | Job expires unanswered orders after the window (default 15 min) and unpaid `payment_pending` after 30 min; restocks and refunds; idempotent when it runs twice |
| **PH-46** | **Console orders API: list, one, accept, reject** | BE | PH-43 | M | Filter by status and date; accept; reject with required reason; transitions through `canTransition`; `statusHistory` written; scoped to the shop; staff role check |
| **PH-47** | **Console: orders inbox and detail** | CON | PH-40 | L | Replaces `pharmacy/orders` placeholder; live list (poll 15 s) with new-order badge and sound option; time left to respond; detail with items, address, phone, payment status; accept and reject dialogs |
| **PH-48** | **Web: checkout** | WEB | PH-37, PH-42 | L | Delivery or pickup, address picker, phone, note, payment method; shows server totals; handles `PRICE_CHANGED`, `OUT_OF_STOCK`, `NOT_SERVICEABLE`; double-click Pay creates one order; payment via the existing payment sheet |
| **PH-49** | **Web: my orders and order detail** | WEB | PH-40 | M | List with active first; detail with items, totals, address, payment, status; "Order again" refills the cart |

## 8. Phase 4: Fulfilment, tracking, refunds

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-50** | **Fulfilment API** | BE | PH-46 | L | `pack`, `dispatch` (assign delivery person), `deliver` (needs the OTP; hash stored, 5 attempts then locked, single use), `ready`, `picked-up` (order code); every move through `canTransition`; delivery role may act only on their assigned orders |
| **PH-51** | **Cancel, partial fill, refunds** | BE | PH-44, PH-50 | L | Patient cancel until packed; shop marks an item unavailable, patient accepts or cancels, total recalculated, partial refund; refund records in the order; wrong-item report creates a dispute record |
| **PH-52** | **Console: fulfilment, dispatch board, delivery view** | CON | PH-40 | L | Replaces `pharmacy/dispatch`; columns by status; assign delivery person; packing slip print view; delivery role sees only "my deliveries" with OTP entry |
| **PH-53** | **Web: tracking, cancel, report a problem** | WEB | PH-40 | M | Timeline from `statusHistory`; polls every 30 s; shop and rider phone; shows delivery OTP when out for delivery; cancel button only while allowed; report form with a fixed reason list |
| **PH-54** | **Order notifications** | BE + INT | PH-46, PH-50 | M | Patient messages for accepted, rejected, packed, out for delivery, delivered, refunded; shop message for a new order; uses existing notification templates, demo inbox shows them; no medicine names in the message text |
| **PH-55** | **Admin: support orders view** | BE + CON | PH-46 | M | Search by order number or phone; full timeline; force-cancel with refund and reason; every admin action in the audit log |

## 9. Phase 5: Revenue, settlements, admin controls

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-60** | **Ledger** | BE | PH-44, PH-51 | M | `pharmacyLedger` entry for every sale, delivery fee, commission and refund, written in the same step as the order change; unit test: ledger sum equals order totals for 20 random order histories |
| **PH-61** | **Revenue API and dashboard** | BE + CON | PH-60 | L | Sales by day, week, month, order count, average order, top 10 products, category split, cancellations; owner and manager only (403 for others); dashboard replaces `pharmacy/page` placeholder; figures equal ledger sums in tests |
| **PH-62** | **Settlements** | BE + CON | PH-60 | L | Generate a statement per shop for a period (gross, commission, refunds, net); admin marks paid with a reference; shop sees statements and CSV export; a refund after settlement appears as a deduction on the next statement |
| **PH-63** | **Invoices and GST export** | BE | PH-43 | M | PDF tax invoice per order (shop GST, HSN, rate-wise tax); monthly GST sales CSV; invoice number sequence per shop without gaps |
| **PH-64** | **Admin: commission, suspend, disputes** | BE + CON | PH-62 | M | Per-shop commission setting (history kept); suspend hides the shop and blocks new orders but lets open ones finish; disputes queue with resolve and refund |
| **PH-65** | **Low-stock and expiry alerts** | BE + CON | PH-16 | S | Dashboard card and daily notification for products under threshold or expiring in 30 days |

## 10. Cross-cutting stories (run alongside)

| ID | Story | Lane | Depends | Size | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **PH-90** | **Import-boundary rule** | INT | PH-31 | S | ESLint rule: search, ranking and reviews code cannot import `apps/api/src/pharmacy/**` or `payments`; a deliberate violating fixture proves it |
| **PH-91** | **Review checklist additions** | RD | PH-01 | S | `docs/review-checklist.md` adds: server-side totals, atomic stock, idempotency, role 403 per route, no medicine names in notifications, Rx never purchasable, money in paise |
| **PH-92** | **End-to-end happy path and failure paths** | BE | PH-50 | L | Test: shop publishes, patient orders, pays, shop accepts, packs, dispatches, delivers with OTP, ledger and invoice correct; plus reject, expiry, cancel, partial refund, last-unit race, webhook replay |
| **PH-93** | **Policy and help copy** | RD | PH-01 | M | Return and refund policy, shop terms, delivery and Rx notice, privacy section for address and order data; English and Hindi; linked from checkout and shop onboarding |
| **PH-94** | **Account deletion handling** | BE | PH-43 | S | Deleting a patient anonymises their orders and addresses, keeps financial records and invoices for the legal period; test covers open orders (deletion blocked until closed) |
| **PH-95** | **Demo script and screenshots** | RD | PH-92 | S | Written walkthrough with seeded accounts for the owner and for the first partner shops |

## 11. Suggested sprints and who works on what

Assumes one BE, one CON, one WEB, one part-time INT and RD. With fewer people, run lanes one after another in the same order.

| Sprint | BE | CON | WEB | INT / RD |
| --- | --- | --- | --- | --- |
| **1** | PH-10, 11, 12, 13, 14 | PH-18, 19 (mock) | PH-34 prep: wait for PH-30, review the lab screens as a model | PH-00, 01, 02 |
| **2** | PH-15, 16, 17, 22, 30 | PH-20, 21, 22 UI | PH-34, 35 (mock) | PH-91 |
| **3** | PH-31, 32, 33, 40, 23 | PH-23 UI, switch screens to real API | PH-36, 37, 42 | PH-90, 93 |
| **4** | PH-41, 43, 44, 45, 46 | PH-47 | PH-48, 49 | PH-93 |
| **5** | PH-50, 51, 54, 55 | PH-52, 55 UI | PH-53 | PH-95 draft |
| **6** | PH-60, 61, 62, 63, 64, 65, 92, 94 | PH-61, 62, 64 UI | polish, Hindi pass, accessibility pass | PH-95, launch checklist |

**Launch cut:** Phases 1 to 4 plus PH-60 (ledger) and PH-63 (invoices). Revenue reports and automated settlements (rest of Phase 5) may follow, with settlements done by hand from the ledger export in the meantime.

**Not in these stories (Phase 6):** prescription upload, master medicine catalogue, courier integration, multi-shop carts, coupons, refill reminders. Each needs its own plan, and prescription upload also needs the legal clearance and ADR first.

## 12. Hand-off notes for whoever picks a story

- Read the lab version first: `apps/api/src/labs/*`, `apps/console/src/app/(app)/lab/*`, `apps/web/src/app/(patient)/lab-bookings`. Same patterns, new nouns.
- Totals, stock and status changes happen **only on the server**. The client shows what the server returns.
- Money is integer paise; never floats.
- If a story needs a field the contract lacks, open a small BE PR to the contract first. Do not define API types inside `apps/web` or `apps/console`.
