# 0011. Pharmacy ordering

- Status: Proposed, 2026-11-26. Decisions D1 to D6 are **recommended defaults, owner to confirm (PH-00)**. Story PH-01. Companion to [pharmacy-module-plan.md](../plans/pharmacy-module-plan.md).
- Legal status: **not reviewed by counsel.** This record is an engineering and product position, not legal advice. Every point marked "counsel to confirm" must be checked by a qualified lawyer before live launch.

## Context

Doqto wants pharmacies to run an online shop from the console and patients to order from them in a Pharmacy section. The PRD listed pharmacy ordering as out of scope for Phase 1. This ADR sets the rules for building it in a limited form, so code can start now and the launch has clear limits.

Selling medicines online in India involves drug licensing, registered-pharmacist supervision, restrictions on scheduled drugs, e-pharmacy rules, tax rules and data-protection duties. We do not state the exact legal position here. Counsel must confirm it.

## Decision

**Timing.** This ADR and a legal review are **required before `PHARMACY_ENABLED` is turned on in live, not before coding.** Coding proceeds behind the flag (off in live, on in demo), as lab reports do with `LAB_REPORTS_ENABLED`.

**Product rules**

1. **OTC only.** Phases 1 to 4 sell over-the-counter items only. A product with `prescriptionRequired` may be listed but cannot be added to a cart; the patient sees "Prescription needed: not available online yet". No prescription upload, no prescription image, no clinical data (ADR 0007 and 0008 still apply). Prescription upload is Phase 6 and needs its own ADR and legal review first.
2. **Blocked schedules: H, H1 and X.** Products matching these schedules cannot be created. Product create and update reject names or generic names found in one block list kept in one config file; admin can take down any product with a reason. A keyword list is a safety net, not proof of compliance: the shop remains responsible for what it lists. Counsel to confirm the schedules and the list to block.
3. **Drug licence and pharmacist registration.** A pharmacy shop is published only after Doqto admin review of its drug licence (number and document) and its registered pharmacist's registration. Both are shown to the reviewer; approval or return is recorded in the audit log. The shop profile stores the licence number. Re-check on renewal or suspension. Counsel to confirm which licences, registrations and e-pharmacy registration or notification apply to Doqto as a platform and to each shop.
4. **Prices.** Selling price is at or below MRP. The order stores a snapshot of price, GST and item details; later edits never change a past order.
5. **No paid influence.** Shop order in lists follows distance and availability only. No commission or payment field exists in the ranking input type; search and ranking code does not import pharmacy or payments code (ADR 0008).

**Return and refund policy (proposed, counsel to confirm)**

- Patient may cancel until the shop marks the order packed; full refund if paid.
- Shop rejection, no response within the window (default 15 minutes) or unpaid timeout (30 minutes) cancels the order with a full refund and restock.
- Partly unavailable orders: the patient accepts the revised total or cancels; partial refund for removed items.
- After delivery: returns are limited to wrong, damaged or expired items, reported within a short window (to be set, for example 48 hours). Medicines are not otherwise returnable once delivered, because of safety and storage rules. Counsel to confirm that this is allowed and how to word it.
- Refunds go back to the original payment method through the payment provider; COD refunds are handled by the shop and recorded.
- Disputes go to a Doqto admin queue; every admin action is audit-logged.

**Data kept and retention (proposed, counsel to confirm periods)**

| Data | Kept | Notes |
| --- | --- | --- |
| Order, items snapshot, amounts, payment status, status history | Yes | Financial records kept for the period tax law requires; counsel and accountant to confirm |
| Invoices (shop GST, HSN, tax) | Yes | Same legal period; invoice numbers without gaps per shop |
| Ledger and settlements | Yes | Same legal period |
| Delivery address and phone (snapshot on the order, address book entries) | While the account is active | On account deletion, orders are anonymised and address book is deleted; financial records stay |
| Delivery OTP | Hash only, single use | Never logged |
| Shop licence number and document, pharmacist registration | While the shop is active, then the legal or audit period | Admin-only access |
| Prescription images or any clinical data | **Not collected** | Out of scope until Phase 6 ADR |

- **Account deletion (PH-94):** blocked while any order is open (payment_pending to out_for_delivery, ready_for_pickup, an awaiting partial fill or an open dispute); the error gives only the count. Then orders keep items, totals, payment and status history but phone, delivery address copy and note are replaced by anonymised markers; address book and cart are deleted. **Invoices are not changed:** they are tax records kept byte-identical for the legal period and still carry the buyer name and address lines (counsel to confirm the period and whether the buyer name may be removed after it). Ledger entries hold no patient data.
- Order data is health-adjacent: medicine names can reveal a condition. So **no medicine names in notifications, SMS or WhatsApp messages or logs**; messages say only "Your order DQ-1234 was accepted".
- Orders and addresses are treated as personal data under DPDP 2023 (consent text, privacy section, grievance contact, data stored in India as in ADR 0007). Counsel to confirm whether order contents count as sensitive and what consent wording is needed.
- Money is integer paise. Totals, stock and status changes happen only on the server.

**Decisions D1 to D6** (owner answered 2026-11-26, PH-00)

| # | Question | Decision |
| --- | --- | --- |
| D1 | Cart across shops | One shop per cart |
| D2 | Product data owner | Each shop owns its products, as with labs; master catalogue in Phase 6 |
| D3 | Delivery | Doqto's own team delivers; no courier. The shop packs and marks the order dispatched; Doqto admin staff deliver and mark final delivery with the OTP |
| D4 | Money collection | Doqto collects the money, not the shop, and pays the shop after delivery. Counsel and accountant to confirm payment-handling, tax and marketplace duties |
| D5 | Commission | Per-shop percentage set by admin, default 0%; flat partner fee not used for now |
| D6 | Launch scope | Pilot city, 2 to 3 shops; more cities later |

Round 2 (2026-11-29): cash on delivery is ON and collected by Doqto delivery staff (delivery orders only; reconciled per staff member per day; settlement-eligible after the cash is confirmed deposited); shop pickup is built (online payment only, pickup code, no delivery fee, uncollected pickups auto-cancel and refund); the delivery fee is set by Doqto admin by distance slabs, platform-wide. Counsel and the accountant must confirm the cash-handling duties (staff cash custody, receipts, tax treatment of COD) before live.

## Consequences

- No pharmacy screen, route or menu is visible in live until the flag is on. The flag must default to off in live and a startup test proves it (PH-02).
- Review checks (PH-91): Rx items never purchasable, restricted-drug block present, no medicine names in notifications, no payment field in ranking input, role 403 on every console route.
- The PRD no longer says pharmacy is never shipped; it says pharmacy ordering is built behind a flag and launches only after this review.
- Policy and help copy (PH-93) is drafted by RD but **published only after counsel has reviewed it**.
- Cost: legal review time and fees land before launch; they do not block development.

## When to revisit

- Counsel advises different rules (schedules, licences, retention, returns): amend this ADR first, then code.
- Owner changes D1 to D6.
- Any move toward prescription upload, a master medicine catalogue, courier integration or multi-shop carts: each needs its own ADR and legal review.
