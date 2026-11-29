# Pharmacy module plan: shop console and patient store

**Date:** 2026-11-26. **Status:** proposal for Raunak's review. No code has changed.
**Branch when started:** cut a new one from `main` (for example `feature/pharmacy`), not from `feature/hospital-clinic-service`.

## 1. Goal

A pharmacy runs its online shop from the console (list products, take orders, pack and dispatch, see revenue). Patients see those same shops in a **Pharmacy** section of the patient app, add medicines to a cart, pay, and follow the delivery until it arrives.

One data set, two front ends: what the shop publishes is what the patient sees.

## 2. What already exists (so we do not rebuild it)

| Piece | Where | State |
| --- | --- | --- |
| `pharmacy` workspace type, sign-up and application | `apps/api/src/console-auth/*`, `packages/shared/src/console-auth.ts` | Works. A pharmacy can register and apply. |
| Pharmacy console skeleton | `apps/console/src/app/(app)/pharmacy/` : `page`, `orders`, `products`, `dispatch`, `profile`, `staff`, `settings` | All are `PlannedScreen` placeholders (5 lines each). |
| Publishing step for pharmacies | `apps/api/src/console-auth/unit-publishing.service.ts:55` | Returns early for `pharmacy`: an approved pharmacy is **not** published anywhere yet. |
| Lab module (closest model) | `apps/api/src/labs/*`, `apps/console/src/app/(app)/lab/*`, patient `lab-bookings`, `labs` | Catalogue, categories, bookings with `statusHistory`, status enum, console and patient views. Copy its shape, not its code. |
| Payments | `apps/api/src/payments/*`, `apps/api/src/integrations/payment/*` | `PaymentProvider` (`createOrder`, `verifyPayment`, `verifyWebhook`, `refund`), demo provider, Razorpay adapter, webhook controller. |
| Notifications, storage, jobs | `apps/api/src/notifications`, `integrations/storage`, `jobs` | Reuse for order updates, product images, timeouts. |
| Roles and staff | `memberships`, workspace switcher | Reuse for pharmacy staff permissions. |
| Contract | `packages/shared` (`CONTRACT_VERSION` 6.22.0) | Add `pharmacy.ts`, bump the version. |

There is **no** patient pharmacy screen, no delivery-address book (verify before building: search `apps/web` and `apps/api` for `address`), and no cart or order code.

## 3. Rules that decide the design (read first)

These come from existing ADRs and the PRD. They are why some features below are phased the way they are.

1. **ADR 0007 / 0008: no clinical data without sign-off.** A prescription image is health data. Phase 1 to 4 sell **over-the-counter (OTC) items only**. Prescription-only medicines may be listed but show "Prescription needed: not available online yet". Prescription upload is Phase 6 and needs its own ADR and legal review first.
2. **Regulation.** Selling medicines online in India needs a valid drug licence, a registered pharmacist, and compliance with e-pharmacy rules; Schedule H, H1 and X drugs are restricted. Get advice **before launch** (Phase 0). Build behind a flag (`PHARMACY_ENABLED`, off in live until cleared), exactly as lab reports use `LAB_REPORTS_ENABLED`.
3. **ADR 0008 (payments): money never changes ranking.** Shop order in the patient list is distance, availability, rating-free and commission-free. A shop cannot pay to rank higher. A lint or test boundary: nothing in search or ranking imports `pharmacy` payments code.
4. **Demo mode first.** Everything works with `PROVIDER_MODE=demo` (demo payment, local storage, Demo inbox) before Razorpay or any courier is connected.
5. **The shop's price is law.** Selling price must be at or below MRP, and the order stores the price at purchase time so later edits never change a past order.

## 4. Decisions (owner answered 2026-11-26, PH-00)

| # | Question | Decision | Effect on the build |
| --- | --- | --- | --- |
| D1 | Cart across shops or one shop per cart? | **One shop per cart.** Adding from another shop asks to replace the cart. | As planned (PH-33, PH-37). |
| D2 | Who owns the product data? | **Each shop owns its products**, same as the lab catalogue. A shared master list is Phase 6. | As planned (PH-15 to 17). |
| D3 | Who delivers? | **Doqto's own team delivers; there is no courier.** The shop packs and marks the order **dispatched** (ready for Doqto delivery). **Doqto admin staff deliver and mark the final delivery** (with the delivery OTP). | **Changes the plan.** The shop has no delivery role and does not assign riders. Delivery is done by Doqto platform staff in the admin console. See the story changes in pharmacy-stories.md section 0. |
| D4 | Who collects the money? | **Doqto collects the money, not the shop.** Doqto passes the money to the shop after delivery (settlement). | Money is held by Doqto, so settlement is released **after delivery**, and a refund before delivery comes from Doqto. Counsel and the accountant still confirm payment-handling and tax duties. |
| D5 | Commission | **Per-shop percentage, default 0%.** Admin can set a percentage for each shop. It is shown to the shop. Flat monthly fee is not used for now. | Ledger and settlements must work with 0% and with any percentage. Commission history is kept (PH-64). |
| D6 | Launch city and shop count | **Same pilot city, 2 to 3 shops.** More cities later. | Do not hard-code one city; keep city on the shop and in search. |

**Round 2 decisions (owner, 2026-11-29)**

1. **Cash on delivery: ON, collected by Doqto staff.** The patient pays cash to the Doqto delivery person at the door (delivery orders only; the shop never handles cash, so D4 still holds). The staff member must record the cash collected before the order can be marked delivered. Staff hand the cash in to Doqto and an admin reconciles it per staff member per day. A COD order is placed without online payment. Its ledger entries become settlement-eligible when the cash is confirmed deposited. A maximum COD order value applies (placeholder, admin-set).
2. **Shop pickup: BUILD it.** Pickup orders are online payment only (cash at the shop would make the shop handle money). The shop marks the order ready for pickup, the patient shows the pickup code, the shop marks it picked up. No delivery fee. A pickup order that is not collected within a window (placeholder 48 hours) is cancelled and refunded. A picked-up order is settlement-eligible like a delivered one.
3. **Delivery fee: set by Doqto admin, by distance.** One platform-wide set of distance slabs (km from the shop to the delivery address) replaces the per-shop fee. Doqto keeps the fee because Doqto delivers (assumption: confirm). Free-delivery-above and minimum order stay per shop (assumption: confirm).

## 5. Features

### 5.1 Pharmacy console (the shop's admin portal)

| Area | Features | Phase |
| --- | --- | --- |
| **Dashboard** | Today: new orders, to pack, out for delivery, revenue; low-stock and expiring alerts; "shop is open/closed" toggle | 5 |
| **Shop profile** | Name, logo, address and map pin, phone, drug licence number and document, GST number, opening hours, delivery on/off, pickup on/off | 1 |
| **Delivery settings** | Serviceable pincodes or radius (km), delivery fee, free-delivery above amount, minimum order, usual delivery time, order cut-off time | 1 |
| **Categories** | Create, rename, reorder, hide. Seed with sensible defaults (Pain relief, Cold and cough, Vitamins, Diabetes care, Baby care, Personal care, Devices, Ayurveda) | 1 |
| **Products** | Name, brand, generic / salt, strength, form (tablet, syrup, ...), pack size, category, images (up to 5), description, MRP, selling price, GST %, HSN, `prescriptionRequired` flag, active/hidden. Search, filter, bulk edit | 1 |
| **Bulk import** | CSV upload with a downloadable template and a row-by-row error report | 1 (basic) |
| **Inventory** | Stock count, low-stock threshold, optional batch and expiry, "out of stock" auto-hide, stock adjustments with a reason (received, damaged, expired, correction), history | 1 |
| **Orders inbox** | New orders with a sound/badge, accept or reject (with reason), time left to respond, order detail (items, address, phone, payment status, notes) | 3 |
| **Fulfilment** | Mark packed, print packing slip and invoice, assign a delivery person, mark out for delivery, mark delivered with the **delivery OTP**, or ready for pickup and picked up. Partial fill: mark an item unavailable, the patient is told and the total is recalculated | 3, 4 |
| **Dispatch board** | Orders grouped by status in columns; today's delivery list per delivery person | 4 |
| **Returns and refunds** | Cancel before dispatch, wrong or damaged item, refund full or partial, reason recorded | 4 |
| **Revenue** | Sales by day/week/month, order count, average order value, top products, category split, cancellations, platform commission, net payable | 5 |
| **Settlements** | Ledger of paid orders, commission, refunds, GST; settlement statements with status (pending, paid) and CSV export | 5 |
| **Invoices and GST** | Tax invoice per order (PDF), monthly GST sales export | 5 |
| **Staff** | Roles: owner, manager (everything), pharmacist (orders, products, stock), delivery (only their assigned deliveries). Owner-only: revenue, settlements, bank details | 1 (roles), 4 (delivery role) |
| **Settings** | Notification preferences (WhatsApp/SMS/email for new orders), bank account for settlements, pause shop | 1, 5 |

### 5.2 Patient app (Pharmacy section)

| Area | Features | Phase |
| --- | --- | --- |
| **Pharmacy home** | Nearby open shops (distance, delivery time, fee), search box, category tiles | 2 |
| **Shop page** | Shop info, open/closed, delivery details, categories, product grid | 2 |
| **Search** | Search products by brand, generic name, or category, within a shop and across nearby shops; filters (category, price, in stock) | 2 |
| **Product page** | Images, name, strength, form, pack, MRP and price, discount, availability, "Prescription needed" notice for Rx items, short description | 2 |
| **Cart** | Quantity change, remove, one shop per cart (D1), price and stock re-checked on every change, bill breakdown (items, delivery fee, GST included, total) | 2 |
| **Checkout** | Choose delivery or pickup, pick or add an address, phone, order note, payment method (online, cash on delivery if the shop allows), place order. Pincode and minimum-order checks before paying | 3 |
| **Payment** | Reuses the booking payment flow: create order, pay, verify, handle failure and retry; refunds on cancel | 3 |
| **My orders** | List (active first), reorder button, filters | 3 |
| **Order tracking** | Timeline: placed, accepted, packed, out for delivery, delivered (or ready for pickup); shop phone to call; delivery person name and phone when out; **delivery OTP** to give on arrival; polls every 30 s like the queue (ADR 0004) | 4 |
| **Cancel, refund, help** | Cancel until packed; refund status shown; "Report a problem" with a reason | 4 |
| **Address book** | Save, edit, delete addresses; default address | 3 |
| **Notifications** | Order accepted, rejected, packed, out for delivery, delivered, refunded | 4 |
| **Reorder and refill** | "Order again" from past orders; refill reminder for repeat items (opt-in) | 6 |
| **Prescription upload** | Upload a prescription for Rx items, pharmacist verifies, then the item can be bought | 6 (gated) |

### 5.3 Doqto admin (inside the console `/admin`)

| Feature | Phase |
| --- | --- |
| Review pharmacy applications: check drug licence and pharmacist registration, approve or send back (reuse the existing review flow, add the **publish** step for pharmacies) | 1 |
| Pharmacy list: suspend or reinstate a shop, view its catalogue size and order stats | 5 |
| Product moderation: take down a product (banned item, wrong claim), restricted-drug keyword block list | 1 |
| Commission setting per shop, settlement run and payout marking | 5 |
| Orders view for support: find an order by number or phone, see its timeline, force-cancel and refund | 4 |
| Disputes queue (wrong item, not delivered) | 5 |

## 6. Order lifecycle

```
placed ── (online payment) ─► payment_pending ─► paid
   │                                               │
   └──────────── (COD) ────────────────────────────┤
                                                   ▼
                          shop responds within the window (default 15 min)
                          ├─ accepted ─► packed ─┬─ out_for_delivery ─► delivered
                          │                      └─ ready_for_pickup ─► picked_up
                          ├─ rejected   (refund if paid)
                          └─ expired    (no response: auto-cancel, refund)
 Any time before packed: cancelled by patient or shop (refund if paid)
 After delivery: return_requested ─► returned / refund_issued   (policy-limited)
```

- One enum in `packages/shared` (`PHARMACY_ORDER_STATUSES`) and one transition table `canTransition(from, to, actor)`; the server rejects anything else.
- Every change appends to `statusHistory` with actor and time (same as lab bookings).
- A job expires unanswered orders and unpaid `payment_pending` orders (reuse `jobs` and `payment-jobs.service.ts`).
- Delivery completes only with the correct OTP (hash stored, attempts limited), or, for pickup, the patient's order code.

## 7. Data model (new collections, all in `apps/api/src/pharmacy/`)

| Collection | Key fields | Indexes |
| --- | --- | --- |
| `pharmacyShops` | `unitId` (the approved pharmacy unit), `slug`, `location` (GeoJSON), `hours`, `delivery` (pincodes or radius, fee, free-above, minimum, eta), `pickupEnabled`, `codEnabled`, `commissionPercent`, `isOpen`, `licence` | `slug` unique, `2dsphere` on location, `unitId` unique |
| `pharmacyCategories` | `unitId`, `name`, `slug`, `order`, `active` | `{unitId, slug}` unique |
| `pharmacyProducts` | `unitId`, `categoryId`, `name`, `brand`, `generic`, `strength`, `form`, `packSize`, `images[]`, `description`, `mrpPaise`, `pricePaise`, `gstPercent`, `hsn`, `prescriptionRequired`, `stock`, `lowStockAt`, `batches[]` (optional), `active` | `{unitId, active}`, text index on name/brand/generic, `{unitId, categoryId}` |
| `stockMovements` | `productId`, `delta`, `reason`, `orderId?`, `actor`, `at` | `{productId, at}` |
| `patientAddresses` | `patientId`, `label`, `line1`, `line2`, `city`, `pincode`, `location?`, `phone`, `isDefault` | `{patientId}` |
| `pharmacyCarts` | `patientId`, `unitId`, `items[{productId, qty}]`, `updatedAt` | `patientId` unique, TTL cleanup |
| `pharmacyOrders` | `number` (human readable), `patientId`, `unitId`, `items[]` **snapshot** (name, strength, pack, qty, mrp, price, gst), `address` snapshot, `fulfilment` (`delivery`/`pickup`), `amounts` (items, delivery, gst, total, in paise), `payment` (`method`, `status`, `gatewayOrderId`, `paymentId`), `status`, `statusHistory[]`, `deliveryOtpHash`, `deliveredBy`, `rejectReason`, `placedAt` | `{unitId, status, placedAt}`, `{patientId, placedAt}`, `number` unique |
| `pharmacyLedger` | `unitId`, `orderId`, `type` (`sale`, `commission`, `refund`, `delivery_fee`), `amountPaise`, `settlementId?`, `at` | `{unitId, at}`, `{settlementId}` |
| `pharmacySettlements` | `unitId`, `periodFrom`, `periodTo`, `gross`, `commission`, `refunds`, `net`, `status`, `paidAt`, `reference` | `{unitId, periodTo}` |

Rules: money is integer paise everywhere; stock is decremented **atomically at order placement** (`findOneAndUpdate` with `stock >= qty`) and restored on cancel/reject/expiry; the cart never reserves stock, the order does.

## 8. API surface (new, under `/api/v1`)

Follow the lab layout in `packages/shared/src/endpoints.ts`.

**Patient**
- `GET /pharmacies?city=&near=&q=` shops; `GET /pharmacies/:slug` shop; `GET /pharmacies/:slug/products?category=&q=&cursor=`; `GET /pharmacies/:slug/products/:id`
- `GET|PUT|DELETE /me/pharmacy-cart`; `POST /me/pharmacy-cart/items`
- `GET|POST|PATCH|DELETE /me/addresses`
- `POST /me/pharmacy-orders` (checkout, returns the payment order), `POST /me/pharmacy-orders/:id/pay/verify`
- `GET /me/pharmacy-orders`, `GET /me/pharmacy-orders/:id` (with timeline), `POST .../cancel`, `POST .../report-problem`

**Console (shop)**, all under `console/workspaces/:id/pharmacy/`
- `shop` (profile, delivery, hours), `categories`, `products` (CRUD, bulk import, stock adjust), `orders` (list, one, `accept`, `reject`, `pack`, `dispatch`, `deliver` with OTP, `ready`, `picked-up`, `refund`), `revenue`, `settlements`, `invoices/:orderId`

**Platform (admin)**: `platform/pharmacies`, `platform/pharmacy-orders`, `platform/pharmacy-settlements`, commission setting.

Every console route is checked for workspace membership and permission on the server (same as `labs.controller.ts`), and patient routes return only the signed-in patient's data.

## 9. Delivery plan

Each phase ends with working, tested software behind `PHARMACY_ENABLED`. Do them in order; each task is a vertical slice (contract, API, console or web screen, tests, mock handlers).

### Phase 0: Decisions and clearance (before code)
- [ ] Confirm D1 to D6 above.
- [ ] Legal and regulatory advice: drug licence rules for online sale, OTC-only list, delivery rules, return policy, GST on medicines, terms for shops. Output: a short note and **ADR 0011 "Pharmacy ordering"** (also amends the PRD "does not ship pharmacy" line and the Phase-2 partner plan).
- [ ] Decide the OTC list rule: a product is Rx if `prescriptionRequired`, and Schedule H/H1/X keywords are blocked at product create.
- [ ] Add `PHARMACY_ENABLED` flag to config and `.env.example` (on in demo, off in live).

### Phase 1: Shop setup and catalogue (console)
- [ ] Shared contract `packages/shared/src/pharmacy.ts`: shop, category, product, stock schemas, status enums; endpoints; bump `CONTRACT_VERSION`.
- [ ] API: `PharmacyModule` with shop profile, categories, products, stock movements; publish step for approved pharmacies in `unit-publishing.service.ts` (creates `pharmacyShops`).
- [ ] Console screens: profile and delivery settings, categories, products list and form with image upload, stock adjust, CSV import, staff roles.
- [ ] Admin: pharmacy application review with licence check; product take-down.
- Done when: an approved demo pharmacy can build a 50-product catalogue with images and stock from the console, and a non-member cannot read or edit it.

### Phase 2: Patient browsing and cart
- [ ] API: public shop list (distance sorted), shop, product list/search, product detail; cart endpoints with price and stock re-validation.
- [ ] Web: `/pharmacy`, `/pharmacy/[slug]`, product page, search, cart drawer and cart page; MSW mock handlers in `apps/web/src/mocks/`; English and Hindi copy.
- [ ] Rx items show the notice and cannot be added.
- Done when: a patient finds a shop by location, searches, builds a cart; changing the shop prompts to replace; an out-of-stock item cannot be added.

### Phase 3: Checkout, payment, order handling
- [ ] Address book (API and web).
- [ ] Checkout: serviceability, minimum order, totals computed **on the server only**; stock decrement in one atomic step; payment through `PaymentProvider`; COD path; idempotent placing (client key).
- [ ] Orders inbox and detail in the console: accept, reject (with reason), expiry job, notifications to the shop.
- [ ] Patient: order placed screen, My orders list, order detail.
- Done when: a demo order goes from cart to paid to accepted in both apps, refunds on rejection/expiry, and double-clicking Pay creates one order.

### Phase 4: Fulfilment, tracking, refunds
- [ ] Pack, dispatch (assign delivery person), deliver with OTP, pickup; dispatch board; delivery role view.
- [ ] Patient tracking timeline (30 s polling), shop and rider contact, cancel until packed, report a problem.
- [ ] Partial fulfilment (item unavailable): recalculated total, patient consent, partial refund.
- [ ] Notifications at each status (reuse notification templates).
- [ ] Admin orders view for support.
- Done when: the full happy path and the cancel, reject, expire and partial-refund paths pass an end-to-end test.

### Phase 5: Revenue, settlements, admin controls
- [ ] Ledger writes on every sale, refund and commission; dashboard and revenue reports with date ranges; low-stock and expiry alerts.
- [ ] Settlement statements, payout marking, CSV export; GST invoice PDF per order and monthly export.
- [ ] Admin: commission per shop, suspend shop, disputes queue.
- Done when: the revenue figures equal the sum of ledger entries in tests, and a refund after settlement shows as a deduction on the next statement.

### Phase 6: Later (separate plans)
- Prescription upload and pharmacist verification (needs the legal clearance and its own ADR).
- Master medicine catalogue with substitutes and search by salt.
- Courier integration, live rider location, delivery slots.
- Multi-shop cart with split payments, coupons and offers, refill reminders, shop ratings (must follow ADR 0010 moderation).

## 10. Testing approach

- **Contract:** schema tests for each new Zod type; the order transition table has a test for every allowed and every forbidden move.
- **API (e2e, like `affiliations.e2e-spec.ts`):** membership scoping on every console route; patient cannot read another patient's order or cart; price and total tampering in the request is ignored; stock never goes below zero under concurrent orders; double payment webhook creates one payment; unanswered order expires and restocks.
- **Money:** unit tests for totals (GST, delivery fee, free-delivery threshold, rounding in paise) and for the ledger and settlement arithmetic.
- **Web and console:** component tests with Testing Library, MSW handlers for every new route (so mock mode shows the whole flow), keyboard and screen-reader checks on cart and forms.
- **Boundary:** a lint rule or test that search and ranking never import pharmacy code (ADR 0008 on payments).
- **Manual demo script** in the PR: shop onboards, lists, patient orders, shop fulfils, patient tracks, revenue matches.

## 11. Review focus (likely to bite, not covered by the happy path)

1. Two patients buying the last unit at once: exactly one order succeeds, the other gets a clear "just sold out".
2. Shop edits the price after the patient opened checkout: the patient is shown the new total before paying, never charged silently.
3. Payment succeeds but the order insert fails (or the webhook arrives before the redirect): reconcile from the gateway order id; never charge without an order.
4. A product is hidden or the shop closes with items still in carts: the cart shows it as unavailable, checkout is blocked, nothing crashes.
5. Delivery OTP guessing and replay: attempts limited, OTP single-use, invalid after cancel.
6. A pharmacist staff member opening revenue or bank details by URL: the API returns 403, not just a hidden menu.
7. Patient deletes their account with open or past orders: orders are anonymised, financial records and invoices are kept for the legal period.
8. Hindi copy and long product names ("Paracetamol 500 mg + Caffeine ...") do not break cards or the packing slip.

## 12. Open risks

| Risk | Mitigation |
| --- | --- |
| Regulatory: online medicine sale rules | Phase 0 advice, OTC-only, feature flag, licence verification at onboarding |
| Shops slow to accept orders, bad patient experience | Response window with auto-expiry and refund, "shop is busy" toggle, SMS/WhatsApp ping to the shop |
| Catalogue entry is heavy for shops | CSV import in Phase 1; master catalogue in Phase 6 |
| Cash on delivery fraud and returns | COD optional per shop, limit by order value, OTP on delivery |
| Scope: this is a full e-commerce build | Strict phase gates; Phases 1 to 4 are the launchable core, 5 can trail by a few weeks with manual settlement |

## 13. Suggested first step

Confirm the six decisions in section 4 and start Phase 0 (legal note and ADR 0011). In parallel, Phase 1's contract and catalogue work does not depend on the legal answer and can start straight away behind the flag.
