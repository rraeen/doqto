# Pharmacy demo script (PH-95)

**Status:** draft, 2026-11-29. Written by reading the code, not by running it. Steps marked *(check)* were not clicked through. Screenshots to capture later are listed in [pharmacy-screenshots.md](pharmacy-screenshots.md). Rules and decisions: [ADR 0011](../adr/0011-pharmacy-ordering.md), [plan](../plans/pharmacy-module-plan.md), [stories](../plans/pharmacy-stories.md) (section 0).

## 0. Set up

**Flags (all in `.env`, see `.env.example`):**

| Setting | Value for the demo |
| --- | --- |
| `PROVIDER_MODE` | `demo` (fixed OTP **123456**, mock payment, messages to the Demo inbox only) |
| `MONGODB_DB_NAME` | must start with `doqto_demo` in demo mode (the seed refuses other databases) |
| `PHARMACY_ENABLED` | unset is **on** in demo mode; set `true` to be sure. Off: pharmacy API routes answer 404 |
| `NEXT_PUBLIC_PHARMACY_ENABLED` | same switch for web and console. Unset is on when `NEXT_PUBLIC_DEMO_MODE=true` |
| `NEXT_PUBLIC_DEMO_MODE` | `true` (demo banner, and the "no real money is charged" note at checkout) |

**Sign in:** any Indian mobile number, code **123456** (patient app). The console uses email or phone plus the password you choose when you register.

**Mock or real console screens.** Each console screen has its own switch. Unset means the on-device mock (no API needed).

| Variable | Value | Screens it switches |
| --- | --- | --- |
| `NEXT_PUBLIC_PHARMACY_API` | `true` | admin pharmacy list and shop controls (`/admin/pharmacies`), shop profile and settings |
| `NEXT_PUBLIC_PHARMACY_PRODUCTS_API` | `real` | products and CSV import |
| `NEXT_PUBLIC_PHARMACY_STOCK_API` | `real` | stock changes |
| `NEXT_PUBLIC_PHARMACY_CATEGORIES_API` | `real` | categories |
| `NEXT_PUBLIC_PHARMACY_ORDERS_API` | `real` | shop orders; also turns on delivery and disputes |
| `NEXT_PUBLIC_PHARMACY_DELIVERY_API` | `real` | admin delivery queue only |
| `NEXT_PUBLIC_PHARMACY_DISPUTES_API` | `real` | admin disputes only |
| `NEXT_PUBLIC_PHARMACY_REVENUE_API` | `real` | revenue on the shop dashboard |
| `NEXT_PUBLIC_PHARMACY_SETTLEMENTS_API` | `real` | settlements (shop and admin) |
| `NEXT_PUBLIC_PHARMACY_ALERTS_API` | `real` | stock alerts on the dashboard |

The patient app uses the real API unless `NEXT_PUBLIC_API_MOCKS=true` (MSW mocks).

**Choose one mode:**
- **All mocks:** run only the console (and web with `NEXT_PUBLIC_API_MOCKS=true`). Quick look only: patient and shop data do not connect.
- **All real (use this for the full story):** API, web and console, every variable above set. Patient, shop and admin then see the same orders.

## Accounts: what exists and what does not

`pnpm seed:pharmacy` (in `apps/api`) builds the API and runs `dist/scripts/seed-pharmacy.js`. Running it again changes nothing. It refuses a non-demo database.

**It creates:** one org "Demo Pharmacy", one verified pharmacy unit, one shop "Sharma Medical Store (demo)" (slug `sharma-medical-store-demo`, Karol Bagh, Delhi 110005, open and listed, Mon to Sat 09:00 to 21:00, delivers to pincodes 110005 to 110008, fee Rs 30, free above Rs 500, minimum Rs 100, 60 minutes), the 8 default categories, and 40 over-the-counter products with opening stock. All marked demo.

**It does NOT create:** any console login, patient, admin, manager or pharmacist. The shop belongs to a placeholder owner id, so **nobody can sign in to run it**. Its commission is 5 percent and COD is flagged on, unlike a real new shop (0 percent). Use it only to show patients a filled shop. To fill a pharmacy you already own: `DEMO_PHARMACY_UNIT_ID=<unit id> pnpm seed:pharmacy`.

**To get a pharmacy login (the real way, as in `apps/api/test/pharmacy-lifecycle.e2e-spec.ts`):**
1. Register a console account (the owner) and sign in to the console.
2. Apply as a pharmacy (API: `POST /api/v1/console/applications`, kind `pharmacy`). Fields: store name, owner name, city, address, drug licence number and valid-until date, pharmacist name and registration number, GST number, home delivery yes or no.
3. A Doqto admin approves it (console `/admin/requests`; API: `POST /api/v1/platform/applications/:unitId/decision` with `approve`).
4. Admin accounts cannot be made in the app. The test sets `platformRole: 'admin'` on the account in the database (`accounts` collection). Do the same once for your admin account.
5. The approved shop starts at commission 0 percent. The test then edits the shop in the database to make it open, listed, with hours and delivery pincodes. In a demo, set these on the profile and settings screens (section 1). *(check: that a shop can list itself with no database edit)*
6. The owner adds a manager and a pharmacist at `/pharmacy/staff`.

**Cast:** Owner (applies, sets up). Manager (orders, stock). Pharmacist (packs). Patient (any phone, code 123456). Doqto admin staff (approve, deliver, pay shops). For partner shops, show the seeded shop to patients, and apply for one or two more shops (use made-up names and licence numbers as in the test) when you need a shop login.

## 1. Shop setup (owner, console)

1. `/pharmacy/profile`: name, address, phone, licence, GST. Save.
2. `/pharmacy/settings`: opening hours, delivery on, pincodes, fee, free-above amount, minimum order, ETA, cutoff time. COD and pickup switches exist but see "What is not ready".
3. `/pharmacy/categories`: add, rename, reorder.
4. `/pharmacy/products`: add a product (price at or below MRP). Try a Schedule H, H1 or X medicine name: it is refused. Mark one product "prescription needed" for section 3.
5. Same page, **Import** wizard (CSV): upload, read the row errors, confirm. Stock can also be imported *(check)*.
6. Stock dialog: add or remove stock and see the movement.

Audience sees: a listed shop ready to sell.

## 2. Admin approval and commission (Doqto admin staff)

1. `/admin/requests` or `/admin/pharmacies`: open the application, read the licence and pharmacist registration, approve (or return with a reason).
2. `/admin/pharmacies`, open the shop: the Commission section shows **0 percent**. Set a new value (for example 2) and save: "Commission saved. The shop was told." It applies only to orders delivered after the change.
3. `/admin/audit` shows the decision.

## 3. Patient browses and orders (patient app)

1. Sign in: any mobile, code 123456.
2. `/pharmacy`: home and search. Open `/pharmacy/sharma-medical-store-demo`, then a product.
3. The prescription product shows "Prescription needed: not available online yet" and cannot be added.
4. Add OTC items to `/pharmacy/cart`. A second shop's item is not allowed (one shop per cart).
5. `/pharmacy/addresses`: add an address in a pincode the shop serves.
6. `/pharmacy/checkout`: bill, delivery fee, returns text above Pay. Place the order, then press the demo pay button ("Demo mode: no real money is charged").
7. `/pharmacy/orders/<id>`: waiting for the shop.

## 4. Shop accepts, packs, dispatches (manager or pharmacist, console)

1. `/pharmacy/orders`: the new paid order. Accept (within the response window, default 15 minutes).
2. Open the order and mark it **packed**.
3. `/pharmacy/dispatch`: mark **dispatched** (ready for Doqto delivery). The shop picks no rider (D3).

## 5. Doqto delivers (Doqto admin staff, console)

1. `/admin/pharmacy-orders`: the delivery queue.
2. Open the dispatched order and press **Start delivery**. The patient now has the delivery code.
3. The patient reads the 6-digit code from their order page. Staff type it under "Delivery code from the patient" and press **Mark delivered**.
4. Five wrong codes lock it. A supervisor uses **Unlock delivery code** with a reason.

## 6. Patient tracking, invoice, problem (patient app)

1. `/pharmacy/orders/<id>`: status, delivery code, Doqto contact.
2. After delivery: open the invoice (shop GST, HSN, tax). Hindi product names print as "?" (known issue).
3. **Report a problem** (wrong, damaged or expired item, inside the report window). This opens a dispute.
4. Admin: `/admin/pharmacy-disputes`, resolve with a full or partial refund.

## 7. Failure demos (use a fresh order each time)

| Case | How | Audience sees |
| --- | --- | --- |
| Shop rejects | Shop rejects at `/pharmacy/orders` | Patient told, full refund, stock back |
| Partial fill | Shop marks one line unavailable | Patient accepts (partial refund, new total) or declines (whole order cancelled and refunded) |
| Patient cancels | Cancel before the shop packs | Refund, stock back |
| Expiry | Leave an order unanswered past the window (default 15 min) or unpaid (30 min) | Order expires, restocked, refunded |
| Price change | Shop changes a price after the item is in the cart | Checkout stops with a price-changed message, nothing charged |
| Rx or COD | Try a prescription item, or COD | Rejected |

Waiting 15 or 30 minutes is slow on stage. *(check: no demo setting to shorten the windows was found; ask engineering.)*

## 8. Money (owner and Doqto admin staff)

1. Doqto collects the payment (D4). Each sale, refund and commission is a ledger entry. The admin sees them per order in the support panel at `/admin/pharmacy-orders`.
2. Owner: `/pharmacy` dashboard shows revenue by day.
3. Admin: `/admin/pharmacy-settlements`: make the weekly statement, open it, mark it paid with the bank reference. *(check: exact button labels)*
4. Owner: `/pharmacy/settlements` shows the statement. Only delivered orders count. Refunds after settlement come off the next statement.

## 9. Suspend a shop (Doqto admin staff)

`/admin/pharmacies`, open the shop, **Suspend shop** with a reason. The shop is hidden from patients and takes no new orders. Open orders can still be finished. Reinstate from the same tool.

## 10. Alerts (shop console)

`/pharmacy` dashboard, "Stock alerts": low or out of stock, and expiring within 30 days or already expired. The links go to `/pharmacy/products?stock=low` and `?stock=out`. Patient notifications never name a medicine.

## What is not ready

| Item | State |
| --- | --- |
| Cash on delivery | Off for patients until the owner decides |
| Shop pickup | Undecided (it conflicts with D4) |
| Delivery fee: who sets it, who gets it | Undecided |
| WhatsApp templates | Waiting for Meta approval |
| Policy and help copy | Draft, waiting for counsel ([legal/pharmacy](../legal/pharmacy/README.md)) |
| Hindi copy | Waiting for a fluent reader |
| Invoice | Hindi product names print as "?" |
| Medicine search across shops | Not built (search is per shop) |
| Real Razorpay | No live run; demo payment only |
| Live launch | Needs legal review of ADR 0011 first |
| Code state | All pharmacy work is uncommitted until the owner commits |
| Demo shop login | None (see Accounts) |
