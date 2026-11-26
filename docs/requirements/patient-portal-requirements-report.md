# Patient Portal: Requirements and Completion Report

**Date:** 2026-11-15
**App:** `apps/web` (patient site, installable PWA) on the shared NestJS API (`apps/api`)
**Purpose:** say what the patient portal must do, what is built, what is missing, and how complete it is, so one feature document per gap can be written next.
**Status of this document:** the first of the set. Next in the set: PRD for the whole ecosystem, then one document per feature. Each requirement below has an ID (`PAT-xx`) so feature documents can point back to it.

---

## 1. How this was assessed

| Done | Not done |
| --- | --- |
| Read the PRD, TDD notes, ADRs, backlog, launch plan and the four older patient audits (20-21 Oct) | No browser click-through of the patient journeys |
| Checked the current code: every patient route, API hooks, flags, shared contract, API modules, API e2e spec names | API e2e tests were not run (need MongoDB) |
| Ran `tsc --noEmit` on the web app: **clean** | No Lighthouse, axe, or real-device test |
| Ran the web unit tests: **31 files, 167 tests, all pass** | Labs, notifications and chat were checked at code level only, not tried |

**The scores below are my judgement from reading the code, not a measurement.** Treat a "%" as "about", and re-check any line before you rely on it. The older audits are partly out of date. For example, reviews, cancel, reschedule, account export and delete, and the notification inbox were missing on 20 Oct and are built now.

## 2. What the patient portal is for

A patient in a Tier-2/3 city finds a verified doctor, books a slot, pays a small fee, knows whether the doctor is in and how long the wait is, goes to the visit, and leaves a review only a real visit can produce. It must work well on a cheap Android phone, in English and Hindi, with phone-number OTP sign-in.

Business rules from the PRD that the portal must respect:

- No doctor can pay to rank higher or hide reviews.
- Reviews only from a verified visit.
- Phase 1 stores no diagnosis, prescription or report data (ADR 0007; labs reports are a recorded exception, ADR 0008).
- Live status always shows "last updated X min ago".
- Two no-shows block online booking for 30 days.

## 3. Completion score

**Overall: about 70 / 100 (in demo mode, before launch).** It was about 67 before the Find a doctor work of 15 Nov 2026.

Weight shows how much the area matters to the Phase 1 promise. "Score" is how complete I judge it.

| # | Area | Weight | Score | Weighted | One-line reason |
| --- | --- | --: | --: | --: | --- |
| 1 | Sign-in and session | 8 | 90% | 7.2 | Phone + OTP, refresh, logout, logout everywhere work on the real API. Real WhatsApp/SMS OTP waits for paperwork. |
| 2 | Find a doctor | 12 | 97% | 11.6 | Search by name, hospital or clinic, area, city, specialty, near me; sort and filters; saved doctors; recent searches; hospital and clinic pages; place choice when booking; sitemap, robots, share data. Left out on purpose: sort by earliest slot and "open now" (they need a live lookup per doctor). |
| 3 | Book and pay | 15 | 80% | 12.0 | Slots, 10-min hold, double-booking guard, demo and Razorpay Checkout code. Never run with real Razorpay keys. Family booking and pay-at-clinic undecided. |
| 4 | My appointments | 10 | 85% | 8.5 | List, detail, visit code, cancel with refund rule, change time, offline card. |
| 5 | **Live status and queue** | 12 | **10%** | 1.2 | **The core promise is not on screen.** The API exists; the patient screen says "live status soon". |
| 6 | Reviews | 8 | 90% | 7.2 | Eligibility, form, edit window, list on doctor page, report, approval status, doctor reply shown. |
| 7 | Notifications | 5 | 80% | 4.0 | Inbox with read state, bell, Web Push. Real WhatsApp waits for paperwork. |
| 8 | Lab tests | 6 | 75% | 4.5 | Labs list, profile, booking requests, report saved to Records. Checked at code level only. |
| 9 | Records | 3 | 75% | 2.25 | Real upload, filter, download. Needs a legal check (health data). |
| 10 | Prescriptions | 2 | 15% | 0.3 | Screen exists but shows **sample data only**; there is no prescription API. |
| 11 | Consult chat | 2 | 65% | 1.3 | Real chat API and a doctor-side screen exist. Scope decision pending (ADR 0007). |
| 12 | Profile, settings, data rights | 4 | 85% | 3.4 | Edit, language, push, export my data, delete account. Grievance contact missing. |
| 13 | Legal and trust pages | 4 | 50% | 2.0 | Privacy and Transparency exist. No Terms, Refund or Contact page; the footer "Terms" link goes to Help. |
| 14 | PWA and offline | 3 | 85% | 2.55 | Install prompt and guide, service worker, offline page, offline visit card. |
| 15 | Production hardening | 6 | 35% | 2.1 | Error, loading, offline and expired-session shell done (WEB-12). No security headers, no robots/sitemap, no analytics or error reporting, no e2e or accessibility tests. |
| | **Total** | **100** | | **70.1** | |

**What the score hides:** the total looks healthy because many small areas are nearly done. The single largest gap, live status and queue (area 5), is the product's main differentiator versus Practo. A launch without it is a booking app, not Doqto. Fixing it alone is worth about +10 points.

## 4. What exists today (confirmed in code)

Public pages: landing, install guide, privacy policy, transparency, login (page and modal).
Signed-in pages: home, search, doctor profile (`/d/[slug]`), book, confirm and pay, appointments list and detail, review, prescription, records, consult list and chat, lab list, lab profile, lab bookings, notifications, profile, edit profile, settings, help, offline.
Shared pieces: English and Hindi (about 1,150 keys each), mock API layer, installable PWA, Razorpay Checkout loader, push subscribe.

## 5. Requirements by area

Legend: **Built** works in the code today. **Partial** works but has a stated gap. **Missing** does not exist. **Decision** needs your answer before it can be written.

### 5.1 Sign-in and session

| ID | Requirement | State |
| --- | --- | --- |
| PAT-01 | Sign in with phone number and 6-digit OTP, with attempt limits and a resend timer | Built |
| PAT-02 | New user adds a name after first sign-in; language chosen before sign-up is kept | Built |
| PAT-03 | Session survives a refresh; one refresh retry on 401; expired session shows a clear sign-in prompt | Built (WEB-12) |
| PAT-04 | Sign out, and sign out of every device | Built |
| PAT-05 | OTP arrives on WhatsApp or SMS in live mode | Blocked on paperwork (WhatsApp provider, SMS DLT) |

### 5.2 Find a doctor

| ID | Requirement | State |
| --- | --- | --- |
| PAT-10 | Search by name, clinic or hospital name, area, city, specialty. Hospitals and clinics also have their own results group and page (`/places/<slug>`) listing their doctors | Built |
| PAT-11 | "Near me" using the phone location | Built |
| PAT-12 | Results load a page at a time and show verified badge, fee, rating | Built |
| PAT-13 | Sort (best match, nearest, highest rated, lowest fee) and filters (fee, language, gender, experience, available today), in the link so they can be shared. No sort or filter can ever depend on payment (tested) | Built. "Earliest slot" and "open now" are deliberately not offered (they need a live lookup per doctor) |
| PAT-14 | Save favourite doctors (private, on the server, up to 100, part of "download my data", deleted with the account) and show recent searches (on the phone only, last five) | Built |
| PAT-15 | Doctor profile: photo, qualifications, registration verified, clinics and hours, fee, review summary, reviews | Built |
| PAT-16 | Public pages are findable: `sitemap.xml` (public pages, every doctor, every hospital and clinic), `robots.txt` (private pages kept out; a demo site allows nothing), share image, title and structured data per doctor and per hospital or clinic | Built |
| PAT-17 | Sample doctors never appear in production | Built (one rule decides, with tests) |

### 5.3 Book and pay

| ID | Requirement | State |
| --- | --- | --- |
| PAT-20 | Pick a date and a real free slot from the API | Built |
| PAT-21 | Slot is held 10 minutes with a countdown; taken slot gives "pick another" | Built |
| PAT-22 | Confirm screen shows fee, clinic, rules (arrive early, release after 15 min) | Built |
| PAT-23 | Pay by Razorpay Checkout (live) or demo button (demo) | Partial: code exists, **never run with real test keys** |
| PAT-24 | Confirmation shows 4-digit visit code, map link, add to calendar | Built (map and calendar not re-checked) |
| PAT-25 | Book for a family member (own name and phone) | Partial: patient name is editable; no saved family profiles, no phone for the other person. **Decision** |
| PAT-26 | Pay-at-clinic option | **Decision** (online only, clinic only, or both) |
| PAT-27 | Online booking blocked 30 days after two no-shows, with a clear message | Not confirmed in the patient screens. Check |

### 5.4 My appointments

| ID | Requirement | State |
| --- | --- | --- |
| PAT-30 | List upcoming and past; detail with doctor, clinic, time, status | Built |
| PAT-31 | Cancel, with the refund amount shown before confirming | Built |
| PAT-32 | Change the time (reschedule keeps fee and visit code) | Built |
| PAT-33 | Visit code visible any time, including offline | Built |
| PAT-34 | Example rows only appear in demo or local builds, clearly labelled | Partial: they exist in non-production builds; labelling should be re-checked |

### 5.5 Live status and queue (the core promise)

| ID | Requirement | State |
| --- | --- | --- |
| PAT-40 | Doctor profile shows today's state (In, Running late with minutes, On leave, Not yet in) and "last updated X min ago" | **Missing** (the profile shows "live status soon") |
| PAT-41 | A booked patient sees "you are number N, about X min" on the appointment, refreshing by polling | **Missing** (API `GET /appointments/:id/position` exists, no screen calls it) |
| PAT-42 | Visible alert when the doctor runs late more than 15 min or cancels, and the offer of the next slot | **Missing** on screen; the alert message pipeline exists in the API |
| PAT-43 | Stale data is shown as stale; offline shows the last value with its time | Missing |
| PAT-44 | Web Push "your turn is near" | Partial: push subscribe exists, the "turn is near" trigger is not confirmed |

### 5.6 Reviews

| ID | Requirement | State |
| --- | --- | --- |
| PAT-50 | "Rate your visit" for completed visits; locked ones show a countdown | Built |
| PAT-51 | Five ratings, recommend yes/no, free text, one per visit, edit within 7 days | Built |
| PAT-52 | Reviews wait for admin approval; patient sees pending, approved, rejected with reason | Built (ADR 0010) |
| PAT-53 | Public list on the doctor page with dimension bars, % recommend, verified visits | Built |
| PAT-54 | Doctor's public reply shown under the review | Built |
| PAT-55 | Report an abusive review | Built |

### 5.7 Notifications

| ID | Requirement | State |
| --- | --- | --- |
| PAT-60 | Inbox with unread count and read state | Built |
| PAT-61 | Booking confirmed, cancelled, rescheduled, refund, reminders (day before, 2 hours before) | Built (in demo, via Demo inbox) |
| PAT-62 | Web Push on or off in settings | Built; **not tested on a real device** |
| PAT-63 | Real WhatsApp and SMS delivery | Blocked on paperwork |

### 5.8 Lab tests

| ID | Requirement | State |
| --- | --- | --- |
| PAT-70 | Find labs, see profile and tests | Built (code level) |
| PAT-71 | Send a lab booking request; patient pays at the lab (launch plan) | Built (code level) |
| PAT-72 | Track lab bookings; download the report; save a copy to Records | Built (code level) |
| PAT-73 | Lab test packages | Out of launch scope |

### 5.9 Records, prescriptions, consult (clinical area, ADR 0007)

| ID | Requirement | State |
| --- | --- | --- |
| PAT-80 | Patient uploads, filters, searches and downloads their own files; private; Doqto does not read them | Built; needs a legal check (DPDP) |
| PAT-81 | **Prescriptions:** a doctor-issued prescription shows in the appointment | **Missing backend.** The screen shows invented sample data. Must be hidden or built; **Decision** |
| PAT-82 | **Consult chat** with a doctor, with attachments and voice-to-text | Partial: chat API and doctor screen exist; attachments and who is allowed to use it need a **Decision** |
| PAT-83 | With the decision made, Phase 2 screens are hidden in production behind one flag | Missing: no such flag exists; they are in the nav today |

### 5.10 Profile, settings and data rights

| ID | Requirement | State |
| --- | --- | --- |
| PAT-90 | Edit name, details, language | Built |
| PAT-91 | Notification and push preferences | Built |
| PAT-92 | Download all my data | Built |
| PAT-93 | Delete my account (type a confirm word; amounts kept for accounts) | Built |
| PAT-94 | Grievance officer and support contact in the privacy policy | Missing: needs your details |

### 5.11 Legal and trust pages

| ID | Requirement | State |
| --- | --- | --- |
| PAT-100 | Terms of use page; footer "Terms" points to it | Missing |
| PAT-101 | Refund and cancellation policy page, matching the refund rule in code | Missing |
| PAT-102 | Contact and support page | Missing |
| PAT-103 | Privacy policy final text (lawyer reviewed), English and Hindi | Draft |
| PAT-104 | Transparency page: ranking rule and review rules | Built |

### 5.12 PWA and offline

| ID | Requirement | State |
| --- | --- | --- |
| PAT-110 | Install prompt after the first booking; install guide for iPhone | Built |
| PAT-111 | Offline page and offline appointment card | Built |
| PAT-112 | Icons, iOS splash, manifest shortcuts and screenshots | Partial: old icons, no splash or shortcuts |

### 5.13 Production hardening

| ID | Requirement | State |
| --- | --- | --- |
| PAT-120 | Error pages, loading skeletons, offline and expired-session handling on every screen | Built (WEB-12) |
| PAT-121 | Security headers: CSP, frame, referrer, permissions policy | **Missing** (only the service-worker file has headers) |
| PAT-122 | The mock service worker file is not shipped to production | Missing (`public/mockServiceWorker.js` is present) |
| PAT-123 | Production build refuses demo mode on a real domain | Missing (`.env.example` sets `NEXT_PUBLIC_DEMO_MODE=true`) |
| PAT-124 | Analytics for the funnel (landing, login, search, profile, book, pay) and error reporting | Missing |
| PAT-125 | End-to-end tests for the golden path in CI, and an accessibility (axe) check | Missing (no `e2e` folder) |
| PAT-126 | Accessibility: keyboard, screen reader, 44 px tap targets, contrast | Not verified |
| PAT-127 | Performance: first-load size, Lighthouse on landing, search, doctor page, on a cheap Android | Not measured |
| PAT-128 | Hindi reviewed by a native speaker | Not done |

## 6. What to build, in order

**Must be done before real users (launch blockers)**

1. **Live status and queue on screen (PAT-40 to PAT-43).** Largest gap. The API is ready, so this is mostly a front-end job plus the late and cancelled alerts.
2. **Decide Prescriptions, Consult, Records (PAT-81 to PAT-83)**, then hide what is not shipping, behind one flag. Today a patient can open a prescription screen that shows made-up medicines.
3. **Legal pages (PAT-100 to PAT-103, PAT-94).** Terms, Refund, Contact, final privacy text, grievance contact. Needs lawyer copy and your details.
4. **Production safety (PAT-121 to PAT-123).** Security headers, remove the mock worker, make demo mode impossible on a real domain.
5. **Payment with real Razorpay test keys (PAT-23)** and **Web Push on a real phone (PAT-62).** These need the accounts.

**Should be done for a commercial-quality launch**

6. Search sort and filters, favourites (PAT-13, PAT-14).
7. Sitemap, robots, share metadata (PAT-16).
8. Analytics and error reporting (PAT-124); end-to-end and accessibility tests (PAT-125, PAT-126).
9. No-show block message check (PAT-27), PWA icons and splash (PAT-112), performance pass (PAT-127), Hindi review (PAT-128).

**Can wait**

Family profiles beyond a name (PAT-25, depending on your decision), lab test packages (PAT-73), prescriptions as a real feature (PAT-81, if you keep it, it needs legal review).

## 7. Decisions needed from you

| # | Decision | My recommendation |
| --- | --- | --- |
| 1 | Prescriptions, Consult chat and Records: hide in production, or ship? | Hide Prescriptions and Consult for launch. Records stays only for lab reports until legal sign-off. |
| 2 | Payment at launch: online only, pay at clinic, or both? | Online only. The PRD's month-1 test is about whether patients pay the fee; pay-at-clinic hides that answer. |
| 3 | Booking for family: Phase 1 or later? | Keep the current "patient name" field; save family profiles later. |
| 4 | Does the booking fee apply to every doctor or only anchor doctors? (open in the PRD) | Needs the month-1 test. |
| 5 | Grievance officer and support contact | Yours to give. |
| 6 | Production domain (`doqto.in` or `doqto.com`) | Pick one before cookies and Razorpay URLs are fixed. |
| 7 | Pilot city | Needed for search defaults, Hindi tone and launch content. |

## 8. Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Live status ships late or stale | The brand promise ("is the doctor in?") fails; patients lose trust | Build PAT-40 to PAT-43 first; show "last updated" on every status |
| Demo data or demo OTP reaches production | Anyone could log in as anyone (fixed OTP `123456`); fake appointments look real | PAT-123, PAT-17; the API already refuses demo mode on a non-demo database |
| Health-data screens go live without legal review | DPDP exposure | Decision 1; hide until reviewed |
| Razorpay and WhatsApp paperwork takes longer than the build | No real payments or messages at launch | Start both now; they run in parallel with the build |
| Payment code never tested with real keys | Failed payments on day one | PAT-23 test with `rzp_test_` keys |

## 9. What happens next

You tell me which features to write up. I recommend starting with the launch blockers in section 6, in that order, one feature document each (what it does, screens, rules, API it uses, states, Hindi and English text, acceptance checks). Each will reference the `PAT-xx` IDs above so a developer knows exactly which line they are closing.
