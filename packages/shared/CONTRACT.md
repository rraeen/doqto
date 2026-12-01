# Doqto API contract

Version **2.1.0** (contract v2, stories BE-12 and BE-21). Owner: BE. Source of truth for shapes is the Zod schemas in `src/`; this file is the readable index. FE and INT import from `@doqto/shared` and never redefine API types.

## Conventions

| Thing | Rule |
| --- | --- |
| Base URL | `/api/v1` (`API_PREFIX`). Swagger UI at `/api/docs`. |
| Auth | Web: httpOnly `doqto_at` / `doqto_rt` cookies only (send `credentials: 'include'`). Mobile: send `X-Doqto-Client: mobile` on `otp/verify` and `refresh` to get tokens in the body, then `Authorization: Bearer <accessToken>`. |
| Ids | 24-char hex strings (`ObjectIdSchema`). Public doctor URLs use `slug`. |
| Instants | ISO 8601 UTC strings, `2026-10-10T04:30:00.000Z` (`IsoDateTimeSchema`). |
| Clinic day | IST date string `YYYY-MM-DD` (`IstDateSchema`). |
| Money | Integer paise. ₹15 is `1500` (`PaiseSchema`). |
| Phones | E.164 Indian mobiles, `+919876543210` (`PhoneSchema`). The web `PhoneInput` outputs this. |
| Lists | `?cursor=&limit=` (default 20, max 50); response `{ items, nextCursor }`, `nextCursor: null` on the last page. |
| Unknown fields | Rejected with `400 VALIDATION_FAILED` on every request body. |
| Enums | `enums.ts`: roles, user status, language, OTP purpose, appointment status and source, doctor state, verification status, would-recommend, payment status, provider mode. |

## Error envelope

Every non-2xx response:

```json
{ "error": { "code": "OTP_INVALID", "message": "Wrong code", "details": { "attemptsLeft": 3 }, "requestId": "…" } }
```

Branch on `code`, never on `message`.

| Code | HTTP | Meaning, `details` |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Body or query invalid. `details.issues: [{ path, message }]` |
| `UNAUTHENTICATED` | 401 | No, invalid or expired access token. Call `/auth/refresh`, then retry once. |
| `FORBIDDEN` | 403 | Role or clinic scope does not allow this. |
| `ACCOUNT_SUSPENDED` | 403 | User status is `suspended` or `deleted`. |
| `NOT_FOUND` | 404 | |
| `CONFLICT` | 409 | Generic conflict. |
| `SLOT_TAKEN` | 409 | Slot booked by someone else (sprint 5). |
| `RATE_LIMITED` | 429 | `details.retryAfterSeconds` when known; also a `Retry-After` header. |
| `OTP_INVALID` | 400 | Wrong code. `details.attemptsLeft` |
| `OTP_EXPIRED` | 400 | No live OTP (expired, never requested, or already used). Request a new one. |
| `OTP_LOCKED` | 400 | 5 wrong codes. Request a new OTP. |
| `REFRESH_INVALID` | 401 | Refresh token unknown, expired or revoked. Log in again. |
| `INTERNAL` | 500 | |

## Sprint 1 endpoints (final in v0)

### `GET /health` (public)

Response `HealthResponse`: `{ status: 'ok', version, providerMode: 'demo' | 'live' }`.

### `POST /auth/otp/request` (public)

Request `OtpRequest`: `{ phone, purpose?: 'login' }`.
Response 200 `OtpRequestResponse`: `{ expiresAt, channel: 'whatsapp' | 'sms' | 'demo' }`. `channel: 'demo'` means no message was sent; the demo code is `123456`.
Errors: `VALIDATION_FAILED`, `RATE_LIMITED` (more than 3 requests in 10 minutes for this phone, or from this IP), `503 INTERNAL` (the code could not be sent; try again).
A new request replaces any earlier unused OTP for the phone. OTPs last 5 minutes.

### `POST /auth/otp/verify` (public)

Request `OtpVerifyRequest`: `{ phone, code, deviceId?, whatsappOptIn? }`. `whatsappOptIn` is the signup consent checkbox (defaults to `true`); it only applies when this login creates the account, and is logged with `WHATSAPP_CONSENT_VERSION`.
Response 200 `OtpVerifyResponse`: `{ accessTokenExpiresAt, refreshTokenExpiresAt, user: Me, isNewUser }`, plus `accessToken` and `refreshToken` only when the request has `X-Doqto-Client: mobile` (web never sees tokens in JSON).
Also sets httpOnly cookies `doqto_at` (15 minutes) and `doqto_rt` (30 days, path `/api/v1/auth`).
Rate limit: 20 verifies per 10 minutes per IP (on top of 5 attempts per code).
Errors: `VALIDATION_FAILED`, `OTP_INVALID` (with `attemptsLeft`), `OTP_EXPIRED`, `OTP_LOCKED` (after 5 wrong codes), `ACCOUNT_SUSPENDED`, `RATE_LIMITED`.
First login creates the user with role `patient`.

### `POST /auth/refresh` (public)

Request `RefreshRequest`: `{ refreshToken? }`. Mobile sends it in the body; web sends `{}` and the `doqto_rt` cookie.
Response 200 `RefreshResponse` (new expiry times; tokens in the body only with `X-Doqto-Client: mobile`) and fresh cookies. The old refresh token is revoked; presenting a revoked token again revokes every token issued from that login.
Errors: `REFRESH_INVALID`, `ACCOUNT_SUSPENDED`.
Make refresh single-flight in the client: one in-flight refresh per tab (and Web Locks across tabs). If two refreshes still race, the loser gets `REFRESH_INVALID` with `details.raced: true` and **no cookie changes**; the winner's new cookies stand, so just retry the original request. A rotated token presented again more than 20 seconds later is treated as theft and revokes the whole login.

### `POST /auth/logout` (public, idempotent)

Request `LogoutRequest`: `{ refreshToken? }` (body or cookie). Response 204, cookies cleared. Unknown tokens still return 204.

### `GET /me` (any logged-in user)

Response `Me`: `{ id, phone, name, roles, language, whatsappOptIn, status, clinicIds, isDemo, createdAt }`. `name` is `null` until set.
Errors: `UNAUTHENTICATED`, `ACCOUNT_SUSPENDED`.

### `PATCH /me` (any logged-in user)

Request `UpdateMeRequest`: any of `{ name (1 to 80 chars), language: 'en' | 'hi', whatsappOptIn }`, at least one. Response `Me`.
Errors: `VALIDATION_FAILED`, `UNAUTHENTICATED`, `ACCOUNT_SUSPENDED`.

## Sprint 2 endpoints (contract v1, BE-05)

Schemas: `doctors.ts`, `clinics.ts`, `admin.ts`, `specialties.ts`. Uploads are `multipart/form-data` with one field `file`; type and size are checked on the bytes (magic numbers), not the file name.

| Method | Path | Who | Request | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/doctors?city=&specialty=&near=lat,lng&radiusKm=&q=&cursor=&limit=` | public | `DoctorSearchQuery` (city or near required; `near` must be inside India, `parseNear`) | `Page<DoctorListItem>` | `VALIDATION_FAILED` |
| GET | `/doctors/:slug` | public | | `DoctorProfile` (listed doctors only) | `NOT_FOUND` |
| POST | `/doctor/onboarding` | logged-in, once | `DoctorOnboardingRequest` | 201 `DoctorPrivateProfile`; adds role `doctor`, status `pending` | `CONFLICT` (already onboarded) |
| GET | `/doctor/profile` | any logged-in user (404 until onboarded; no `@Roles('doctor')` because the role reaches the token only at the next refresh) | | `DoctorPrivateProfile` | `NOT_FOUND` (not onboarded) |
| PATCH | `/doctor/profile` | doctor | `UpdateDoctorProfileRequest` (editable fields only; `null` only clears the nullable ones) | `DoctorPrivateProfile`; a real name change or a registration change sends verification back to `pending` (warn before saving) | `VALIDATION_FAILED` for `ratingSummary`, `verification`, `isListed`, `slug`, `null` on a required field or any unknown field; `CONFLICT` (saved elsewhere meanwhile: reload) |
| PUT | `/doctor/registration-document` | doctor | file: PDF/JPEG/PNG/WebP up to 5 MB (`REGISTRATION_DOC_*`) | `RegistrationDocumentResponse`; verification back to `pending` | `VALIDATION_FAILED` |
| PUT | `/doctor/photo` | doctor | file: JPEG/PNG/WebP up to 2 MB (`PHOTO_*`) | `DoctorPrivateProfile` | `VALIDATION_FAILED` |
| POST | `/clinics` | doctor | `CreateClinicRequest` | 201 `ClinicPrivate`; caller is owner and linked | |
| GET | `/clinics/mine` | doctor, clinic_staff | | `{ items: ClinicPrivate[] }` | |
| GET | `/clinics/:id` | owner, its doctors, its staff | | `ClinicPrivate` (`staff` is empty for read-only staff) | `FORBIDDEN`, `NOT_FOUND` |
| PATCH | `/clinics/:id` | owner or its doctors | `UpdateClinicRequest` (`location: null` clears the pin) | `ClinicPrivate` | `FORBIDDEN` |
| POST | `/clinics/:id/photos` | owner or its doctors | file: photo, max `CLINIC_PHOTOS_MAX` (6) | `ClinicPrivate` | `CONFLICT` (limit) |
| DELETE | `/clinics/:id/photos/:index` | owner or its doctors | | `ClinicPrivate` | `NOT_FOUND` |
| POST | `/clinics/:id/staff` | owner or its doctors | `AddStaffRequest` (user created if new; role `clinic_staff`) | `ClinicPrivate` | `CONFLICT` (already staff) |
| DELETE | `/clinics/:id/staff/:userId` | owner or its doctors | | `ClinicPrivate` | `NOT_FOUND` |
| GET | `/geo/geocode?city=&address=&state=&pincode=` | doctor profile or clinic staff (30/min per user) | `GeocodeQuery` | `GeocodeResponse` (may be empty: place the pin by hand) | |
| GET | `/admin/doctors?status=pending&cursor=&limit=` | admin | `AdminDoctorQueueQuery` | `Page<AdminDoctorQueueItem>`, oldest submission first | |
| GET | `/admin/doctors/:id` | admin | | `AdminDoctorDetail` (5-minute signed `documentUrl`, `reviewToken`); each view is audit-logged | `NOT_FOUND` |
| POST | `/admin/doctors/:id/verify` | admin | `VerifyDoctorRequest` (`reviewToken` from the detail; `notes` required to reject and shown to the doctor) | `DoctorPrivateProfile` | `NOT_FOUND`; `CONFLICT` (already decided, the doctor changed something since the detail was opened, a parallel decision, or approve with no document): reload the detail; audit-logged with what was reviewed |

Rules worth knowing:
- `isListed` is computed, never written: verified **and** `missing` is empty (registration document, at least one clinic, specialties, qualifications, booking fee).
- Slugs are `dr-<name>-<city>` with a numeric suffix on collision; they never change once the doctor is listed.
- Specialties are keys from `SPECIALTIES` (with `en` and `hi` labels); the API rejects anything else.
- Coordinates in requests are `{ lat, lng }` (`LatLngSchema`, India bounds, which catches swapped values). Responses use GeoJSON `[lng, lat]` and carry a ready `mapsUrl`.
- Ranking never sees payment data (TDD 5.8).
- City search matches the city of the doctor's primary (first) clinic (DB doc 3.2); `near` matches any of their clinics. The offset cursor can shift by one if a doctor is listed or unlisted between pages.
- After `POST /doctor/onboarding`, call `POST /auth/refresh` so the access token carries role `doctor`. The `/doctor/*` and `/clinics` routes check for a doctor profile, not the token role, so they work before the refresh.
- Clinic `photoUrls` are public URLs; `DELETE /clinics/:id/photos/:index` unlinks the photo (the storage object stays until storage gets a delete method).

## Sprint 3 endpoints (contract v2, BE-12)

Schemas: `schedules.ts`, `clinic-console.ts`, `status.ts`. Clinic console routes take `clinicId` and `doctorId` (one clinic can have several doctors). "Clinic team" means the clinic owner, its doctors and its staff; the doctor must work at that clinic (`NOT_FOUND` otherwise). Dates are IST `YYYY-MM-DD`; today is computed in IST.

| Method | Path | Who | Request | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/doctor/schedules/:clinicId?doctorId=` | clinic team | `doctorId` defaults to the caller's own doctor profile | `Schedule` (`updatedAt: null` if never saved) | `FORBIDDEN`, `NOT_FOUND` |
| PUT | `/doctor/schedules/:clinicId?doctorId=` | clinic team | `PutScheduleRequest` (replaces the whole schedule) | `Schedule` | `VALIDATION_FAILED` (overlapping blocks, duplicate exception dates) |
| GET | `/clinic/appointments?clinicId=&doctorId=&date=` | clinic team | `DaySheetQuery` | `DaySheetResponse` (sorted for the front desk, with the doctor's live status when `doctorId` is given) | |
| POST | `/clinic/appointments` | clinic team | `CreateClinicAppointmentRequest` (`walk_in` today without slot; `whatsapp_manual` / `phone_manual` with `date` and optional `slotStart` on the schedule) | 201 `DaySheetItem`, status `confirmed`, no fee | `SLOT_TAKEN`, `VALIDATION_FAILED` (slot not on the schedule) |
| POST | `/clinic/queue/:appointmentId/send-otp` | clinic team | | `SendVisitOtpResponse` (6-digit OTP to the patient's phone, purpose `visit`) | `RATE_LIMITED` (3 per 10 minutes per phone), `CONFLICT` (not waiting to check in) |
| POST | `/clinic/queue/check-in` | clinic team | `CheckInRequest` (`visit_code` or `otp`) | `QueueActionResponse`; token assigned, visit verified | `OTP_INVALID` (`attemptsLeft`), `OTP_LOCKED` (visit code: 5 wrong tries lock it 15 minutes), `OTP_EXPIRED`, `CONFLICT` (already checked in, or not today) |
| POST | `/clinic/queue/next` | clinic team | `QueueNextRequest` | `QueueActionResponse` (`completed` = the consult just ended, `appointment` = the one now called, or `null` if the queue is empty) | `CONFLICT` (`currentAppointmentId` no longer in consult: a double tap) |
| POST | `/clinic/queue/:appointmentId/no-show` | clinic team | | `QueueActionResponse` | `CONFLICT` |
| POST | `/clinic/queue/:appointmentId/move` | clinic team | `QueueMoveRequest` (place before another waiting patient; logged) | `QueueActionResponse` | `CONFLICT` |
| PUT | `/clinic/status` | clinic team | `UpdateStatusRequest` | `DoctorStatus` | `VALIDATION_FAILED` (`running_late` without `delayMinutes`) |
| GET | `/doctors/:id/status` | public | | `DoctorStatus` for today (default `not_started` with `updatedAt: null`); `Cache-Control: public, s-maxage=15` | `NOT_FOUND` (not a listed doctor) |
| GET | `/appointments/:id/position` | the patient, clinic team | | `AppointmentPosition` | `NOT_FOUND` |

Queue rules (TDD 6.2, 6.3):
- Tokens are per doctor per day, issued at check-in, never repeated.
- Effective time: slot start if a booked patient checks in no later than 10 minutes after it, else the check-in time. The queue is sorted by effective time, then token.
- Wait estimate: tokens ahead (counting the patient in consult) times the doctor's average consult (EWMA, starts at 8 minutes), plus time until the doctor's `etaAt` while `not_started` or `running_late`; shown as about 20% either side. `null` once seen, cancelled, or when the doctor is on leave or done.
- Poll `GET /doctors/:id/status` and `/appointments/:id/position` every 30 seconds (clinic console: day sheet every 15 seconds).
- At the end of the IST day (23:45, BE-20) a job marks bookings nobody checked in as `no_show` and completes verified visits still open (checked in or in consult) with `reviewUnlockAt` = end of day + 24 hours, so a clinic cannot block a review by never pressing next (TDD 5.2). The doctor becomes `done_for_day` unless on leave.
- Routes that name a `clinicId` answer `FORBIDDEN` to someone outside the clinic team; routes that name an appointment answer `NOT_FOUND`.
- `DoctorProfile.todayStatus` (on `GET /doctors/:slug`) is now filled with the same `DoctorStatus`.

## Sprint 4 endpoints (contract 2.1.0, BE-21 to BE-23)

Schemas: `notifications.ts`.

| Method | Path | Who | Request | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/me/notifications?cursor=&limit=` | logged in, **demo mode only** | `MyNotificationsQuery` | `Page<MyNotification>`, newest first; `text` is the rendered message, secret parameters (visit codes) shown as `••••` | `NOT_FOUND` in live mode |
| GET | `/admin/notifications?status=&cursor=&limit=` | admin | `AdminNotificationsQuery` | `Page<AdminNotification>`, newest first, phone masked | `FORBIDDEN` |

Outbox rules (TDD 6.4, 7):
- Statuses: `queued`, `sending` (claimed by the sender), `sent`, `delivered`, `read`, `failed`, `skipped` (kept for dedupe, not sent: daily cap reached or account not active).
- The sender runs every 10 seconds: first try plus 3 retries (30 s, 2 min, 8 min), then `failed`. Bad input to the provider fails at once.
- Users with `whatsappOptIn: false` get SMS (also when they opt out after the message was queued). OTPs never go through the outbox.
- At most 4 WhatsApp status alerts (running late, turn near) per patient per IST day (`WHATSAPP_ALERTS_PER_DAY`).
- Alerts on `PUT /clinic/status`: running late by 20+ minutes alerts today's booked patients who have not checked in (walk-ins are already there), and again each time the delay grows by 15+ minutes. On leave cancels today's remaining bookings; done for the day cancels bookings whose slot is still to come. Cancelled online bookings get `appointment_cancelled_by_clinic` with a rebook link and are owed their fee (refund lands with BE-29).
- After `next`, `no-show` and `move`, the patient who is now 3 tokens away (counting the one in consult) gets `turn_near` once.
- Dedupe keys: `delay:<appointmentId>:<minutes>`, `cancel:<appointmentId>`, `turn:<appointmentId>`.
- `GET /doctors/:id/status` (BE-23): `Cache-Control: public, s-maxage=15, max-age=15`, no personal data.

## Pharmacy console (contract 6.23.0, PH-10)

Schemas: `pharmacy.ts`; paths: `ENDPOINTS.consolePharmacy`. All routes are under `/console/workspaces/:id/pharmacy` and need a console session that is a member of the approved `pharmacy` service with the needed permission (`FORBIDDEN` otherwise; a service that is not approved or not a pharmacy is `FORBIDDEN`/`NOT_FOUND` as for labs). Every route may also return `UNAUTHENTICATED`. Money is integer paise (the CSV file uses rupees). Stock changes only on the server. The API is behind `PHARMACY_ENABLED`.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/shop` | | `PharmacyShop` | `FORBIDDEN`, `NOT_FOUND` (shop not published yet) |
| PUT | `/shop` | `PutPharmacyShopRequest` (replaces profile, hours, delivery, pickup, COD) | `PharmacyShop` | `VALIDATION_FAILED` (overlapping hours, radius <= 0 or > 50 km, radius without a map pin, neither delivery nor pickup, bad PIN code, phone or GST number), `FORBIDDEN` |
| PUT | `/shop/open` | `SetPharmacyOpenRequest` | `PharmacyShop` | `FORBIDDEN`, `NOT_FOUND` |
| GET | `/categories` | | `PharmacyCategoryList` (by `order`, with `productCount`) | `FORBIDDEN` |
| POST | `/categories` | `CreatePharmacyCategoryRequest` | `PharmacyCategory` | `VALIDATION_FAILED`, `CONFLICT` (same name or `PHARMACY_CATEGORIES_MAX` reached) |
| PUT | `/categories/order` | `ReorderPharmacyCategoriesRequest` (all ids) | `PharmacyCategoryList` | `VALIDATION_FAILED` (repeated id), `CONFLICT` (ids are not exactly the shop's categories) |
| PATCH | `/categories/:categoryId` | `UpdatePharmacyCategoryRequest` | `PharmacyCategory` | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` (name in use) |
| DELETE | `/categories/:categoryId` | | 204 | `NOT_FOUND`, `CONFLICT` (the category still has products; hide it or move them) |
| GET | `/products?q=&categoryId=&status=&stock=&cursor=&limit=` | `PharmacyProductListQuery` | `PharmacyProductPage` (`total` included) | `VALIDATION_FAILED` |
| POST | `/products` | `CreatePharmacyProductRequest` (`stock` is the opening count) | `PharmacyProduct` | `VALIDATION_FAILED` (price above MRP, bad GST or HSN, restricted drug name with a clear message), `NOT_FOUND` (category), `CONFLICT` (SKU in use) |
| GET | `/products/:productId` | | `PharmacyProduct` | `NOT_FOUND` |
| PATCH | `/products/:productId` | `UpdatePharmacyProductRequest` (no `stock`) | `PharmacyProduct` | `VALIDATION_FAILED` (a lone price is checked against the stored other one), `NOT_FOUND`, `CONFLICT` (SKU in use) |
| DELETE | `/products/:productId` | | 204 (hides the product; history is kept) | `NOT_FOUND` |
| POST | `/products/:productId/images` | multipart `file` (`PHARMACY_IMAGE_MIME_TYPES`, up to `PHARMACY_IMAGE_MAX_BYTES`) | `PharmacyProduct` | `VALIDATION_FAILED` (type or size), `CONFLICT` (already `PHARMACY_PRODUCT_IMAGES_MAX` pictures), `NOT_FOUND` |
| DELETE | `/products/:productId/images/:index` | | `PharmacyProduct` | `NOT_FOUND` |
| POST | `/products/:productId/stock` | `AdjustPharmacyStockRequest` (`delta`, `reason`, `note`) | `PharmacyStockAdjustmentResult` | `VALIDATION_FAILED` (delta 0, wrong sign for the reason, unknown reason), `CONFLICT` (stock would go below 0; `details.stock` has the current count), `NOT_FOUND` |
| GET | `/products/:productId/stock-movements?cursor=&limit=` | `PharmacyStockMovementQuery` | `PharmacyStockMovementPage` (newest first) | `NOT_FOUND` |
| GET | `/products/import/template` | | CSV file with the `PHARMACY_IMPORT_COLUMNS` header | `FORBIDDEN` |
| POST | `/products/import` | multipart `file` (CSV, up to `PHARMACY_IMPORT_FILE_MAX_BYTES` and `PHARMACY_IMPORT_ROWS_MAX` rows) | `PharmacyImportResult` (valid rows saved, invalid skipped; same SKU updates, no duplicates) | `VALIDATION_FAILED` (not a CSV, too big, too many rows, wrong header) |

Rules: `pricePaise <= mrpPaise`; a product with `prescriptionRequired: true` is listed but not sold online yet; `outOfStock` and `lowStock` are set by the server (`stock` 0, and `stock <= lowStockAt`); a closed shop (`isOpen: false`) takes no new orders whatever its hours say.

## Pharmacy: browse and cart (contract 6.24.0, PH-30)

Schemas: `pharmacy-public.ts`; paths: `ENDPOINTS.pharmacies`, `pharmacyProduct`, `myPharmacyCart*`. Behind `PHARMACY_ENABLED` (off: `NOT_FOUND`). Money is integer paise and prices include GST. **ADR 0008:** no public shape carries a commission, a payment or a boost, and the shop list has no `sort`: shops are ordered by distance (those without a pin after, then by name), so a shop cannot pay for position. An unknown query key is `VALIDATION_FAILED`. Prescription-only products are listed and shown but cannot be added to a cart.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/pharmacies?city=&near=&radiusKm=&pincode=&q=&openNow=&cursor=&limit=` | `PharmacySearchQuery` (public) | `PharmacyShopList` (published shops; `open`, `distanceKm`, `deliveryFeePaise`, `etaMinutes`, `deliversToYou`) | `VALIDATION_FAILED` (bad `near`, `pincode`, unknown key) |
| GET | `/pharmacies/:slug` | | `PharmacyShopPage` (card plus about, hours, licence number, categories with visible products) | `NOT_FOUND` (unknown or unpublished) |
| GET | `/pharmacies/:slug/products?category=&q=&inStock=&cursor=&limit=` | `PharmacyProductsQuery` | `PharmacyProductCardPage` (`total` included; hidden and inactive products never returned) | `VALIDATION_FAILED`, `NOT_FOUND` (shop) |
| GET | `/pharmacy-products/:id` | | `PharmacyProductDetail` | `NOT_FOUND` (hidden, inactive or unpublished shop) |
| GET | `/me/pharmacy-cart?fulfilment=` | `PharmacyCartQuery` (`delivery` default, or `pickup`) | `PharmacyCart` (price and stock re-checked on this read) | `UNAUTHENTICATED`, `VALIDATION_FAILED` |
| PUT | `/me/pharmacy-cart` | `PutPharmacyCartRequest` (`shopSlug`, `items`, `replace`) | `PharmacyCart` | `UNAUTHENTICATED`, `VALIDATION_FAILED` (repeated product, product of another shop), `NOT_FOUND` (shop or product), `CONFLICT` (see below) |
| DELETE | `/me/pharmacy-cart` | | `PharmacyCart` (empty; safe to repeat) | `UNAUTHENTICATED` |
| POST | `/me/pharmacy-cart/items` | `AddPharmacyCartItemRequest` (`productId`, `qty` default 1, `replace` default false; adds to the quantity) | `PharmacyCart` | `UNAUTHENTICATED`, `VALIDATION_FAILED`, `NOT_FOUND` (product), `CONFLICT` |
| PATCH | `/me/pharmacy-cart/items/:productId` | `UpdatePharmacyCartItemRequest` (`qty` 1 to `PHARMACY_CART_LINE_QTY_MAX`) | `PharmacyCart` | `UNAUTHENTICATED`, `VALIDATION_FAILED`, `NOT_FOUND` (not in the cart), `CONFLICT` (`not_enough_stock`) |
| DELETE | `/me/pharmacy-cart/items/:productId` | | `PharmacyCart` (an unknown line is not an error) | `UNAUTHENTICATED` |

**Cart conflicts.** A cart change that cannot go through is `CONFLICT` (409) with `error.details` = `PharmacyCartConflictDetails`; the client branches on `details.reason`: `different_shop` (the cart holds another shop; `currentShop`, `requestedShop` and `currentItemCount` let the client ask "replace your cart?", then send the same request again with `replace: true`), `prescription_required`, `not_enough_stock` (`availableQty`, `productId`), `unavailable` (hidden, removed or out of stock), `shop_unavailable` (shop not published).

**Cart read.** `shop` is `null` for an empty cart. Each line is priced at today's price and has `availableQty` and an `issue` (`out_of_stock`, `not_enough_stock`, `unavailable`, `prescription_required`, else `null`); lines with an issue stay in the cart but are left out of `bill`. `bill` has `itemsPaise`, `deliveryFeePaise` (0 when free or for pickup), `gstIncludedPaise` (inside the items, never added), `totalPaise = itemsPaise + deliveryFeePaise`, `mrpTotalPaise`, and the hints `amountToFreeDeliveryPaise` and `amountToMinimumPaise`. `blockers` lists what stops checkout (`empty`, `unavailable_items`, `below_minimum`, `shop_closed`, `delivery_off`); `canCheckout` is true when it is empty. The server's totals are the truth: `computePharmacyBill`, `pharmacyGstIncludedPaise` and `pharmacyDiscountPercent` are exported so the API and the mocks use the same rules.

## Pharmacy: admin review and takedown (contract 6.26.0, PH-23)

Schemas: `pharmacy-admin.ts`; paths: `ENDPOINTS.platform.pharmacies`, `pharmacy`, `pharmacyProducts`, `pharmacyProductHide`. Every route needs the admin role (`PlatformAuthGuard`; a provider or a patient is `FORBIDDEN`/`UNAUTHENTICATED`) and is behind `PHARMACY_ENABLED`. The application itself is reviewed with the existing `/platform/applications` routes: its detail already carries the drug licence number and validity, the pharmacist name and registration number, the GST number and the address, and approving or sending it back publishes or unlists the shop (PH-12) and is audit-logged. Nothing there changes.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/platform/pharmacies?status=` | `status` is a unit status (default: all submitted) | `AdminPharmacyList` | `VALIDATION_FAILED`, `FORBIDDEN` |
| GET | `/platform/pharmacies/:unitId` | | `AdminPharmacyDetail` (shop address, GST, licence number and document, pharmacist registration, licence end date, counts) | `NOT_FOUND`, `FORBIDDEN` |
| GET | `/platform/pharmacies/:unitId/products?q=&hidden=&cursor=&limit=` | `AdminPharmacyProductsQuery` | `AdminPharmacyProductPage` (every product of the shop, hidden ones included, with `visible` and `hidden`) | `VALIDATION_FAILED`, `NOT_FOUND`, `FORBIDDEN` |
| POST | `/platform/pharmacies/:unitId/products/:productId/hide` | `HidePharmacyProductRequest` (`reason`, 5 to 300 characters) | `AdminPharmacyProduct` | `VALIDATION_FAILED` (no reason), `NOT_FOUND`, `FORBIDDEN` |
| DELETE | `/platform/pharmacies/:unitId/products/:productId/hide` | | `AdminPharmacyProduct` (restored to what it was before it was hidden; safe to repeat) | `NOT_FOUND`, `FORBIDDEN` |

Rules: hiding sets the product inactive and records the reason, the time and the admin, and writes an audit entry (`pharmacy.product_hide` with the reason, `pharmacy.product_restore`; the product name is not copied into it). A hidden product disappears from the patient site, shop pages and carts at once (carts show the line as `unavailable`). The shop sees `PharmacyProduct.adminHidden` (`reason`, `at`) in its console product list and **cannot turn the product back on**: `PATCH .../products/:id` with `active: true` is `CONFLICT` while it is hidden. Hiding again replaces the reason. The shop owner is told by email with a fixed text that names no medicine (ADR 0011); a failed email never stops the takedown.

## Pharmacy: addresses, orders and statuses (contract 6.27.0, PH-40)

Schemas and the status table: `pharmacy-orders.ts`; paths: `ENDPOINTS.myAddresses`, `myAddress`, `myPharmacyOrders`, `consolePharmacy.order*`, `platform.pharmacyOrder*`. Behind `PHARMACY_ENABLED` (off: `NOT_FOUND`). Money is integer paise and prices include GST; the bill is `PharmacyBill` from the cart. Patient routes return only the signed-in patient's data (another patient's id is `NOT_FOUND`). Every route may also return `UNAUTHENTICATED`.

**Owner decisions applied.** D3: Doqto's own team delivers. The shop accepts, rejects, packs and marks an order `dispatched` (= ready for Doqto delivery); Doqto staff (actor `doqto_delivery`, in the admin console) mark it `out_for_delivery` and `delivered` with the delivery OTP. There is no rider assignment and no shop delivery role. D4: Doqto collects all money, so the payment method is `online`; `cod` is reserved in `PharmacyPaymentMethod` but checkout answers `VALIDATION_FAILED` for it (`isPharmacyPaymentMethodEnabled`) until the owner decides. **Shop pickup (PH-102, built).** `fulfilment: 'pickup'`, the statuses `ready_for_pickup` and `picked_up`, `pickupCode` and the routes `orderReady` and `orderPickedUp`. Pickup is paid online only (`cod` is `VALIDATION_FAILED` for pickup), has no address and no delivery fee, and needs the shop's `pickupEnabled` (else `NOT_SERVICEABLE` `pickup_off`). The shop marks a packed order ready; the patient shows `pickupCode` (visible only while `ready_for_pickup`); the shop enters it to mark the order picked up (5 wrong entries lock it: `OTP_LOCKED`). Not collected within `PHARMACY_PICKUP_WINDOW_HOURS` (48): the system cancels it with a full refund and restock.

### Status table

Actors: `patient`, `shop`, `doqto_delivery` (Doqto staff: delivery and support), `system` (payment confirmation, expiry jobs). `canTransition(from, to, actor)` is the only rule; the server refuses everything else (`CONFLICT`, or `FORBIDDEN` for the wrong actor). A move to the same status is refused. `PHARMACY_ORDER_TRANSITIONS` is the table:

| From | To | Actors |
| --- | --- | --- |
| `payment_pending` | `placed` | `patient` (verify call), `system` (webhook) |
| `payment_pending` | `cancelled` | `patient`, `system` |
| `payment_pending` | `expired` | `system` (after `PHARMACY_PAYMENT_WINDOW_MINUTES`) |
| `placed` | `accepted` | `shop` |
| `placed` | `rejected` | `shop` (reason) |
| `placed` | `cancelled` | `patient`, `doqto_delivery` (support) |
| `placed` | `expired` | `system` (shop did not answer within `PHARMACY_SHOP_RESPONSE_MINUTES`) |
| `accepted` | `packed` | `shop` |
| `accepted` | `cancelled` | `patient`, `shop` (reason), `doqto_delivery` |
| `packed` | `dispatched` | `shop` (= ready for Doqto delivery) |
| `packed` | `cancelled` | `doqto_delivery` |
| `dispatched` | `out_for_delivery` | `doqto_delivery` (picked up from the shop) |
| `dispatched` | `cancelled` | `doqto_delivery` |
| `out_for_delivery` | `delivered` | `doqto_delivery`, only with the correct OTP |
| `out_for_delivery` | `cancelled` | `doqto_delivery` (failed delivery) |
| `packed` | `ready_for_pickup` | `shop` (pickup orders only) |
| `ready_for_pickup` | `picked_up` | `shop` (with the pickup code) |
| `ready_for_pickup` | `cancelled` | `shop`, `doqto_delivery`, `system` (pickup window over) |

Finished (no move leaves them): `rejected`, `delivered`, `cancelled`, `expired`, `picked_up`. After packing, the patient and the shop can no longer cancel; only Doqto can. Moving to `rejected`, `cancelled` or `expired` gives the stock back and, if the order was paid, starts a refund (`payment.status` `refund_pending`, then `refunded` or `refund_failed`). **Settlement:** an order counts for the shop's settlement only when `delivered` or `picked_up` (`isPharmacySettlementEligible`). Every move appends to `statusHistory` with actor and time.

### Patient routes

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/me/addresses` | | `PharmacyAddressList` (default first, then newest; up to `MY_ADDRESSES_MAX` = 10) | |
| POST | `/me/addresses` | `CreatePharmacyAddressRequest` (`label`, `name`, `phone`, `line1`, `line2`, `city`, `state`, 6-digit `pincode`, optional map pin, `isDefault`) | `PharmacyAddress` (the first address is the default; `isDefault: true` makes this the only default) | `VALIDATION_FAILED`, `CONFLICT` (already 10) |
| PATCH | `/me/addresses/:id` | `UpdatePharmacyAddressRequest` (any field) | `PharmacyAddress` | `VALIDATION_FAILED`, `NOT_FOUND` |
| DELETE | `/me/addresses/:id` | | 204 (deleting the default makes the newest other address the default; orders keep their own copy) | `NOT_FOUND` |
| POST | `/me/pharmacy-orders` | `CreatePharmacyOrderRequest` + header `Idempotency-Key` | `CreatePharmacyOrderResponse` (`order` in `payment_pending`, `payment` = the gateway order to pay) | see checkout errors |
| POST | `/me/pharmacy-orders/:id/pay/verify` | `VerifyPharmacyPaymentRequest` (Razorpay result) | `PharmacyOrder` (`placed`) | `VALIDATION_FAILED` (bad signature), `NOT_FOUND`, `CONFLICT` (not payable now) |
| POST | `/me/pharmacy-orders/:id/pay/demo` | `{}` (demo mode only) | `PharmacyOrder` | `NOT_FOUND` (live mode), `CONFLICT` |
| POST | `/me/pharmacy-orders/:id/pay/retry` | `{}` | `CreatePharmacyOrderResponse` (the same open gateway order, or a new one after a failed payment) | `NOT_FOUND`, `CONFLICT` (not `payment_pending`, or the payment window passed) |
| GET | `/me/pharmacy-orders?filter=&cursor=&limit=` | `PharmacyOrderListQuery` (`all`, `active`, `past`; newest first) | `PharmacyOrderPage` of `PharmacyOrderSummary` | `VALIDATION_FAILED` |
| GET | `/me/pharmacy-orders/:id` | | `PharmacyOrder` (items, bill, address and shop copies, payment, `statusHistory`, `canCancel`) | `NOT_FOUND` |
| POST | `/me/pharmacy-orders/:id/cancel` | `CancelPharmacyOrderRequest` (`reason` optional) | `PharmacyOrder` | `NOT_FOUND`, `CONFLICT` (already packed or finished) |
| POST | `/me/pharmacy-orders/:id/report-problem` | `ReportPharmacyProblemRequest` (`kind`, `note`) | `PharmacyOrder` | `NOT_FOUND`, `CONFLICT` (not delivered) |

**Checkout.** The server recomputes everything from the patient's cart; the only client number it reads is `expectedTotalPaise`, which it compares with its own total. Stock is taken atomically when the order is created and given back on reject, cancel and expiry. Send `Idempotency-Key` (8 to 64 of `A-Z a-z 0-9 _ -`): the same key and body returns the same answer without a second order or charge; the same key with a different body is `CONFLICT`; a missing or malformed key is `VALIDATION_FAILED`. `paymentMethod` defaults to `online`; `cod` is `VALIDATION_FAILED` for now. `fulfilment: 'delivery'` needs `addressId` (one of the patient's own, else `NOT_FOUND`); `pickup` must not send one and must be paid `online`. Checkout errors (all `409` unless said): `OUT_OF_STOCK` (`details` = `PharmacyOutOfStockDetails`), `PRICE_CHANGED` (`PharmacyPriceChangedDetails`: `expectedTotalPaise`, `newTotalPaise`, `bill`; nothing is charged, the client shows the new bill and asks again), `NOT_SERVICEABLE` (`PharmacyNotServiceableDetails.reason`: `pincode_not_served`, `outside_radius`, `delivery_off`, `pickup_off`), `BELOW_MINIMUM` (`minOrderPaise`, `amountToMinimumPaise`), `SHOP_CLOSED`; an empty cart or a cart line that cannot be sold is `VALIDATION_FAILED`.

**Delivery OTP.** `PharmacyOrder.deliveryOtp` (6 digits) is set only while the status is `out_for_delivery`, for the patient to read to Doqto delivery; it is `null` in every other status and never appears in the shop or admin shapes. The server stores only a hash and allows `PHARMACY_DELIVERY_OTP_ATTEMPTS` (5) wrong entries (`OTP_INVALID` with `details.attemptsLeft`), then the order is locked (`OTP_LOCKED`) for Doqto support. The code works once.

### Shop routes (console)

Under `/console/workspaces/:id/pharmacy`. Need the `orders` permission (owner, manager and pharmacist have it, PH-22); `FORBIDDEN` otherwise; `NOT_FOUND` for another shop's order. The shop never sees the delivery OTP or gateway ids, and has no rider routes.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/orders?status=&q=&cursor=&limit=` | `PharmacyShopOrderListQuery` (`q`: order number or patient phone) | `PharmacyShopOrderPage` (`total` included; `respondBy` on `placed` rows) | `VALIDATION_FAILED` |
| GET | `/orders/:orderId` | | `PharmacyShopOrder` (`actions` = the moves the table allows the shop now) | `NOT_FOUND` |
| POST | `/orders/:orderId/accept` | `{}` | `PharmacyShopOrder` | `NOT_FOUND`, `CONFLICT` (not `placed`, or expired meanwhile) |
| POST | `/orders/:orderId/reject` | `PharmacyReasonRequest` (`reason`, 3 to 200 characters; the patient sees it) | `PharmacyShopOrder` (refund started) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` |
| POST | `/orders/:orderId/pack` | `{}` | `PharmacyShopOrder` | `NOT_FOUND`, `CONFLICT` (not `accepted`) |
| POST | `/orders/:orderId/dispatch` | `{}` | `PharmacyShopOrder` (`dispatched`: ready for Doqto delivery) | `NOT_FOUND`, `CONFLICT` (not `packed`) |
| POST | `/orders/:orderId/cancel` | `PharmacyReasonRequest` | `PharmacyShopOrder` (only from `accepted`; refund started) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` |
| POST | `/orders/:orderId/ready` | `{}` | `PharmacyShopOrder` (`ready_for_pickup`; pickup orders only, needs `orders`) | `NOT_FOUND`, `CONFLICT` (not `packed`, or a delivery order) |
| POST | `/orders/:orderId/picked-up` | `PickedUpPharmacyOrderRequest` (`code`, 6 digits) | `PharmacyShopOrder` (`picked_up`, settlement eligible) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT`, `OTP_INVALID` (`attemptsLeft`), `OTP_LOCKED` |

### Doqto delivery and support routes (platform)

Need a console session with the platform `admin` role (checked in the database on every request); a provider gets `FORBIDDEN`. Actor `doqto_delivery`.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/platform/pharmacy-orders?status=&q=&cursor=&limit=` | `PharmacyAdminOrderListQuery` (`q`: number or phone) | `PharmacyAdminOrderPage` (`total`; rows carry `shopName`, `pincode`) | `VALIDATION_FAILED`, `FORBIDDEN` |
| GET | `/platform/pharmacy-orders/:id` | Query `reveal=phone` or `reveal=address` (optional) | `PharmacyAdminOrder`. Phone and street are masked until `reveal`, and only when the caller has `pii.phone` or `pii.address`. A successful reveal writes one `adminViewLogs` row (`accountId`, `orderId`, `field`, `at`). The timeline is `statusHistory` (status, time, actor) plus `deliveredTo`. | `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED` |
| GET | `/platform/pharmacy-orders/riders` | `orderNumber` | Delivery people in that order's zone, each with `openOrders`. | `FORBIDDEN`, `NOT_FOUND` |
| POST | `/platform/pharmacy-orders/assignments` | `orderNumbers`, `accountId`, optional `reason` | Assigns those orders when they share a zone and the run is within the setting (default 8). A move of an order that already has a person needs `reason`. The person is emailed or texted. | `VALIDATION_FAILED`, `CONFLICT`, `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/assignments/release` | `orderNumber`, `reason` | Sends the order back to the queue. The previous person no longer sees it. | `VALIDATION_FAILED`, `CONFLICT`, `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/claim` | `orderNumber` | A delivery person takes an unassigned order when claiming is on (default off). The second person gets `CONFLICT` `already_taken`. | `CONFLICT`, `FORBIDDEN` |
| GET | `/platform/pharmacy-orders/mine` | | The caller's orders, area first. Shop name and phone, area, PIN, cash to collect. | `FORBIDDEN` |
| GET | `/platform/pharmacy-orders/my-day` | | Today's delivered count, cash collected, and cash still held. | `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/fail` | `reason` (`nobody_home`, `wrong_address`, `patient_refused`, `other`) | Returns the order to the dispatcher. Cash is unchanged. | `CONFLICT`, `FORBIDDEN` |
| POST | `/platform/pharmacy-cash/close` | `date`, optional `note` | Closes the cash day. A difference needs a note of at least 5 characters. | `VALIDATION_FAILED`, `CONFLICT`, `FORBIDDEN` |
| POST | `/platform/me/totp/setup` | | `otpauthUrl`, `secret`, and 8 `recoveryCodes`, shown once. Super admin and finance only. | `FORBIDDEN`, `CONFLICT` (already on) |
| POST | `/platform/me/totp/confirm` | `code` | Turns the authenticator on. | `TOTP_REQUIRED`, `FORBIDDEN` |
| POST | `/platform/team/:id/totp/reset` | | Another super admin clears the authenticator. Audited. | `FORBIDDEN`, `CONFLICT` |
| GET | `/platform/audit/views` | `accountId`, `day` (both optional) | Who viewed a phone or address: person, order, field, time. | `FORBIDDEN`, `VALIDATION_FAILED` |
| GET | `/platform/security-settings` | | Idle minutes (default 30) and the patient-detail window in hours (default 2). | `FORBIDDEN` |
| PUT | `/platform/security-settings` | `idleMinutes`, `piiWindowHours` | Saves those two settings. | `VALIDATION_FAILED`, `FORBIDDEN` |
| GET | `/platform/reports/totals` | | `PlatformTotals`. One row per IST day: `orderCount`, `revenuePaise`, `averageDeliveryMinutes`, `averageApprovalMinutes`. No name, phone, address, or order id. | `FORBIDDEN` |
| PUT | `/platform/pharmacy-delivery-fees` | `SetPharmacyDeliveryFeesRequest` (`slabs`, `reason` of at least 5 characters) | `PharmacyDeliveryFees`. Audited with the slabs before and after. Orders already placed keep the fee stored on them. | `VALIDATION_FAILED`, `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/out-for-delivery` | `{}` | `PharmacyAdminOrder` | `NOT_FOUND`, `CONFLICT` (not `dispatched`), `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/deliver` | `DeliverPharmacyOrderRequest` (`otp`) | `PharmacyAdminOrder` (`delivered`, settlement-eligible) | `VALIDATION_FAILED`, `OTP_INVALID`, `OTP_LOCKED`, `NOT_FOUND`, `CONFLICT` (not `out_for_delivery`), `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/cancel` | `PharmacyReasonRequest` | `PharmacyAdminOrder` (failed delivery or support force-cancel; a paid order is refunded) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT`, `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/unlock-otp` | `PharmacyReasonRequest` | `PharmacyAdminOrder` (wrong-code counter reset; the same OTP works again) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` (not `out_for_delivery`, or not locked), `FORBIDDEN` |

**Delivery OTP lock.** After `PHARMACY_DELIVERY_OTP_ATTEMPTS` (5) wrong codes `deliver` answers `OTP_LOCKED` (400, `details.attemptsLeft` 0) for that order, and a correct code is refused too until an admin calls `unlock-otp` with a reason (audit-logged). A wrong code before that is `OTP_INVALID` with `details.attemptsLeft`. A delivered order cannot be delivered again (`CONFLICT`).

## Pharmacy: invoices and GST export (contract 6.30.0, PH-63)

Schemas: `pharmacy-invoices.ts`; paths: `ENDPOINTS.myPharmacyOrders.invoice`, `consolePharmacy.orderInvoice`, `consolePharmacy.gstExport`. Behind `PHARMACY_ENABLED` (off: `NOT_FOUND`). A tax invoice exists only for a `delivered` order (anything earlier is `CONFLICT`). It is made on the server the first time it is asked for (or when the shop exports the month it was delivered in), and every later download is the same invoice: same number, same content.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/me/pharmacy-orders/:id/invoice` | | `application/pdf` (attachment `invoice-<number>.pdf`) | `UNAUTHENTICATED`, `NOT_FOUND` (not the caller's order), `CONFLICT` (not delivered yet) |
| GET | `/console/workspaces/:id/pharmacy/orders/:orderId/invoice` | | `application/pdf` | `FORBIDDEN` (no `orders` permission), `NOT_FOUND`, `CONFLICT` (not delivered yet) |
| GET | `/console/workspaces/:id/pharmacy/gst-export?month=YYYY-MM` | `PharmacyGstExportQuery` | `text/csv` (attachment `gst-sales-<month>.csv`, columns `PHARMACY_GST_EXPORT_COLUMNS`) | `FORBIDDEN` (owner and manager only: it needs the `shopSettings` permission, which a pharmacist does not have), `VALIDATION_FAILED` (bad month) |

**Invoice.** Shop name, address, GST number and drug licence number; invoice number, order number and dates; the patient's name and delivery address (as on the order); a line per item with HSN, quantity, unit price (GST included), taxable value, GST rate and GST amount; a tax summary by rate (CGST and SGST halves when the shop and the patient are in the same state, IGST otherwise); the delivery fee on its own line **with no GST** (the cart has none; to be revisited with the accountant); the total. Prices include GST, so tax is `pharmacyGstIncludedPaise(line amount, rate)` per line and the taxable value is the rest; the invoice tax is the sum of the line taxes and equals the order's `bill.gstIncludedPaise`. The HSN comes from the product when the invoice is first made and is then kept. The PDF carries no delivery code, payment ids or internal ids, and its text is Latin-1 (a character outside it, such as Devanagari, prints as `?`).

**Invoice number.** `PH/<shop code>/<financial year>/<serial>` (`PHARMACY_INVOICE_NUMBER_REGEX`): the shop code is the last six characters of the pharmacy's service id, the financial year runs April to March of the **delivery date in IST**, the serial is 6 digits from 000001 per shop and year. **Guarantee:** a serial is taken only by successfully storing the invoice that carries it (unique on shop, year and serial), so a failure, a retry or a crash can never use up a number and leave a gap, and a number is never reused or given to a second order. Two requests at the same moment cannot both take the same serial: the loser retries with the next. Numbers stay consecutive as long as no invoice record is deleted (nothing in the API deletes one). Order of numbers follows when each invoice was first made, not strictly the delivery date.

**GST sales CSV.** One `Invoice` row per GST rate of each invoice delivered in the month (IST), with the delivery fee in the 0% row, and one `Credit` row (negative) per refund processed in the month for a delivered order, its tax in proportion to the invoice (all of it for a refund of the whole). Amounts are rupees with two decimals; text cells starting with `=`, `+`, `-` or `@` are prefixed with `'` so a spreadsheet never runs them. Exporting makes any missing invoices of that month first (oldest delivery first), up to `PHARMACY_GST_EXPORT_MAX_INVOICES`.

## Pharmacy: partial fill and problems (contract 6.31.0, PH-51)

Schemas: `pharmacy-orders.ts` (partial-fill and problem shapes) and `pharmacy-cases.ts` (disputes). Behind `PHARMACY_ENABLED`. Money is integer paise. Every refund goes through one refund service: a refund is named by a key, asking again with the same key changes nothing, and the sum of refunds can never pass what the patient paid.

**Partial fill (some items unavailable).** While an order is `accepted` (before packing) the shop can mark an item unavailable. The order then waits for the patient (`partialFill.status` `awaiting_patient`) and the shop cannot pack it (`CONFLICT`); the shop can mark more items in the same round, which restarts the patient's `PHARMACY_PARTIAL_FILL_WINDOW_MINUTES` (15) clock. The patient accepts or declines:

- **Accept:** the server removes the marked lines (`items[].unavailable` is `true`), rebuilds the bill with the shared bill rules, gives the stock of those lines back once, and refunds the difference (key `partial-<changeId>`). The delivery fee never goes up: it stays what was charged, or drops if free delivery now applies. The shop's minimum order is not checked again (the shop started the change). Prices, GST and the delivery OTP of the kept lines do not change. The order stays `accepted`; the shop can pack it, or start another round for other lines.
- **Decline:** the whole order is cancelled (actor `patient`), stock returns and everything paid is refunded.
- **No answer:** after the window the system cancels the whole order the same way (history note says so; the actor shown is `patient`, because the table gives `system` no move out of `accepted`) and refunds in full.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| POST | `/console/workspaces/:id/pharmacy/orders/:orderId/unavailable` | `MarkPharmacyItemUnavailableRequest` (`productId`, optional `reason`) | `PharmacyShopOrder` (needs `orders`) | `VALIDATION_FAILED`, `FORBIDDEN`, `NOT_FOUND` (not this shop's order, or the product is not on it), `CONFLICT` (not `accepted`, already marked, or it would remove every line: reject or cancel instead) |
| POST | `/me/pharmacy-orders/:id/partial-fill/accept` | `{}` | `PharmacyOrder` | `NOT_FOUND`, `CONFLICT` (nothing waiting for an answer) |
| POST | `/me/pharmacy-orders/:id/partial-fill/decline` | `{}` | `PharmacyOrder` (cancelled, refunded) | `NOT_FOUND`, `CONFLICT` |

`PharmacyOrder`, `PharmacyShopOrder` and `PharmacyAdminOrder` carry `partialFill` (`PharmacyPartialFill` or `null`: `changeId`, `status`, `reason`, `lines`, `requestedAt`, `respondBy` while waiting, `decidedAt`, `refundPaise`, `newTotalPaise`) and `dispute` (`PharmacyDisputeSummary` or `null`). Both are optional in the schema so older clients and mocks keep parsing.

**Report a problem.** `POST /me/pharmacy-orders/:id/report-problem` (`ReportPharmacyProblemRequest`) works for a `delivered` order within `PHARMACY_PROBLEM_WINDOW_HOURS` (48, a placeholder for counsel) of delivery, else `CONFLICT`. It opens a dispute (one open dispute per order and `kind`; a second is `CONFLICT`) and answers with the order, whose `dispute` shows it. The dispute keeps the order id, the `kind` and its status only: the patient's `note` is not stored on it.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/platform/pharmacy-disputes?status=&cursor=&limit=` | `PharmacyDisputeListQuery` | `PharmacyDisputePage` (open ones oldest first, `total`) | `VALIDATION_FAILED`, `FORBIDDEN` |
| GET | `/platform/pharmacy-disputes/:id` | | `PharmacyDispute` | `NOT_FOUND`, `FORBIDDEN` |
| POST | `/platform/pharmacy-disputes/:id/resolve` | `ResolvePharmacyDisputeRequest` (`outcome` `resolved`, `refunded` or `rejected`, `note`, `refundPaise` for a refund) | `PharmacyDispute` | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` (already closed, or a refund above what is left), `FORBIDDEN` |

Admin role only, every action audit-logged. A refund outcome refunds through the order's refund service with key `dispute-<id>`.

## Pharmacy: revenue (contract 6.32.0, PH-61)

Schemas: `pharmacy-revenue.ts`; path: `ENDPOINTS.consolePharmacy.revenue`. Behind `PHARMACY_ENABLED`. **Owner and manager only** (it needs the `shopSettings` permission, as the GST export does): a pharmacist, a staff member without it and a non-member get `FORBIDDEN`.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/console/workspaces/:id/pharmacy/revenue?from=&to=&granularity=` | `PharmacyRevenueQuery` (`from`, `to` as IST `YYYY-MM-DD`, default the last 30 days; `granularity` `day` default, `week` from Monday, `month` from the 1st; at most 400 days) | `PharmacyRevenue` | `FORBIDDEN`, `VALIDATION_FAILED` (bad date, `to` before `from`, over 400 days), `UNAUTHENTICATED` |

Every figure is a sum of the shop's ledger entries (PH-60), in integer paise, with positive magnitudes (`commissionPaise` and `refundsPaise` are what is taken off). D4: Doqto collects, the shop is paid after delivery, so **delivered sales, commission and the delivery fee are counted on the day the order was delivered** and **refunds on the day they were processed** (for delivered orders). `netPaise = deliveredSalesPaise - commissionPaise - refundsPaise` (the delivery fee is in no net: who gets it is an open owner point). A refund takes back the items first and the delivery fee last: the part of a refund that gave back the fee is taken off `deliveryFeesPaise` (which is therefore net of refunded fees and can be negative in a period), not off `refundsPaise`. `periods` has every period of the range, empty ones as zeros. `awaitingDelivery` is paid, undelivered orders as of now (sales minus refunds; a cancelled and refunded order counts for nothing). `payableNowPaise` is the ledger's unsettled eligible balance (`balanceEligible`); `payableNowWithDeliveryFeesPaise` adds the fees. `topProducts` (10) and `categories` come from the line snapshots of orders delivered in the range; a product's category is its current category. `ended` counts paid orders rejected, cancelled or expired in the range, with their share of all ended and delivered orders. Nothing in the response names a patient or an address.

## Pharmacy: settlements (contract 6.34.0, PH-62)

Schemas: `pharmacy-settlements.ts`; paths: `ENDPOINTS.platform.pharmacySettlements*` and `ENDPOINTS.consolePharmacy.settlement*`. Behind `PHARMACY_ENABLED`. D4: Doqto collects the money and pays the shop after delivery (by hand, weekly, at first). D5: commission is the shop's percentage, default 0%.

**What a statement is.** For one shop and a period end (`periodTo`, an IST day), a statement takes every ledger entry that is **payable** (an order was delivered, or a refund was made after delivery) and **not settled yet** that became payable before the end of that day, and puts them on one statement. So an entry is on exactly one statement, and a refund made after a statement was settled lands on the next one as a deduction. `grossPaise` is the delivered sales, `commissionPaise` and `refundsPaise` are what is taken off, `netPaise = gross - commission - refunds`. The delivery fee is shown on its own (`deliveryFeesPaise`, less any refunded) and is in no net: who receives it is an open owner point (one switch in the API). A statement is made once per shop and period (`ST/<shop code>/<period end>`); asking again returns it (`exists`). The lines of a statement carry the order number, the kind of entry and the amount: no patient, address or medicine.

**Negative balances.** If what is payable adds up to less than nothing (a refund after the last statement and no sales since), no statement is made: the result is `carried_forward` with the negative amount, the entries stay unsettled, and the next run that has sales takes them as a deduction. The shop sees the amount as a negative `payableNowPaise`.

**Doqto staff** (admin role, `PlatformAuthGuard`):

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/platform/pharmacy-settlements?status=&unitId=&from=&to=&cursor=&limit=` | `AdminPharmacySettlementsQuery` | `AdminPharmacySettlementList` (`from`, `to` bound `periodTo`) | `VALIDATION_FAILED`, `FORBIDDEN` |
| GET | `/platform/pharmacy-settlements/:id` | | `AdminPharmacySettlementDetail` (with `lines`) | `NOT_FOUND`, `FORBIDDEN` |
| POST | `/platform/pharmacy-settlements/generate` | `GeneratePharmacySettlementRequest` | `PharmacySettlementResult` | `VALIDATION_FAILED`, `NOT_FOUND` (shop), `FORBIDDEN` |
| POST | `/platform/pharmacy-settlements/generate-all` | `GenerateAllPharmacySettlementsRequest` | `GenerateAllPharmacySettlementsResult` (shops with nothing are only counted) | `VALIDATION_FAILED`, `FORBIDDEN` |
| POST | `/platform/pharmacy-settlements/:id/pay` | `MarkPharmacySettlementPaidRequest` (`reference`) | `AdminPharmacySettlementDetail` | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` (already paid with another reference, or the reference is used by another statement), `FORBIDDEN` |
| GET | `/platform/pharmacy-settlements/export?status=&unitId=&from=&to=` | as the list | `text/csv` (`PHARMACY_SETTLEMENT_EXPORT_COLUMNS`, default `status=pending`) | `VALIDATION_FAILED`, `FORBIDDEN` |

Marking paid needs a payout reference, writes the audit log, and cannot be undone. The same reference on the same statement again is safe and returns it; a different one is `CONFLICT`. A reference can be used on only one statement.

**The shop** (owner only: it needs the `settlements` permission, which is never given to staff; a manager, a pharmacist and non-members get `FORBIDDEN`):

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/console/workspaces/:id/pharmacy/settlements?cursor=&limit=` | `CursorQuery` | `PharmacySettlementList` (with `payableNowPaise`) | `FORBIDDEN` |
| GET | `/console/workspaces/:id/pharmacy/settlements/:settlementId` | | `PharmacySettlementDetail` | `NOT_FOUND` (another shop's statement too), `FORBIDDEN` |
| GET | `/console/workspaces/:id/pharmacy/settlements/:settlementId/export` | | `text/csv` of the lines (order number, entry, amount in rupees, date) | `NOT_FOUND`, `FORBIDDEN` |

## Pharmacy: commission and suspension (contract 6.35.0, PH-64)

Schemas: `pharmacy-admin-controls.ts`; paths: `ENDPOINTS.platform.pharmacyCommission`, `pharmacyCommissionHistory`, `pharmacySuspend`, `pharmacyReinstate`. Admin role only (signed out `UNAUTHENTICATED`, a provider `FORBIDDEN`), behind `PHARMACY_ENABLED`, every action audit-logged. The disputes queue uses the routes of 6.31.0 (`/platform/pharmacy-disputes`).

**Commission (owner decision D5).** A percentage per shop, from 0 to 100 with at most 2 decimals, 0 until Doqto sets it. Each change is kept in a history (percent, previous percent, who, when, note). The shop reads its current percent in its profile (`PharmacyShop.commissionPercent`, read-only) and is emailed when it changes (the email carries the percent only). A change applies only to orders **delivered after it**: the ledger takes the percent when an order is delivered and never rewrites an entry already written.

**Suspension.** A suspended shop is not listed (shop list, shop page, product pages), cannot be put in a cart (the cart shows it unavailable) and checkout answers `SHOP_CLOSED`. Orders already placed finish as normal: the shop can accept, pack and dispatch, Doqto delivers, refunds, expiry and the payment webhook keep working. Approving or re-approving the application does not list a suspended shop again; only `reinstate` does. The reason is shown to the shop (console banner and shop settings, `PharmacyShop.suspension`) and to Doqto staff (`AdminPharmacyDetail.suspension`); the shop owner is also emailed (the email names no reason).

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| PUT | `/platform/pharmacies/:unitId/commission` | `SetPharmacyCommissionRequest` (`percent`, `reason` of at least 5 characters, optional `note`) | `PharmacyCommissionHistory` (the same value again changes nothing). The audit stores the percent before and after and the reason. | `VALIDATION_FAILED` (above 100, below 0, more than 2 decimals, missing reason), `NOT_FOUND` (no published shop), `FORBIDDEN` |
| GET | `/platform/pharmacies/:unitId/commission-history` | | `PharmacyCommissionHistory` (newest first) | `NOT_FOUND`, `FORBIDDEN` |
| POST | `/platform/pharmacies/:unitId/suspend` | `SuspendPharmacyRequest` (`reason`, 5 to 300 characters) | `AdminPharmacyDetail` | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT` (already suspended), `FORBIDDEN` |
| POST | `/platform/pharmacies/:unitId/reinstate` | `{}` | `AdminPharmacyDetail` | `NOT_FOUND`, `CONFLICT` (not suspended), `FORBIDDEN` |

Additive optional fields: `PharmacyShop.suspension` (`{ at, reason }` or `null`), `AdminPharmacySummary.suspended`, `AdminPharmacyDetail.suspension` and `AdminPharmacyDetail.commissionPercent`.

## Read shapes still to be finalised

| Schema | DB doc | Used by | Final in |
| --- | --- | --- | --- |
| `Appointment` | 3.5 | my appointments, position | v2/v3 (BE-12, BE-24) |

## Pharmacy: cash on delivery (contract 6.40.0, PH-101)

Owner decision: the patient pays cash to the Doqto delivery person; the shop never handles cash. Delivery orders only (pickup is online only), shop `codEnabled` (new shops default on), total at most `PHARMACY_COD_MAX_PAISE`; otherwise checkout answers `VALIDATION_FAILED` with a clear message. A COD order skips the gateway: it is `placed` at once, stock is taken, the shop is emailed, the patient gets `pharmacy_order_placed_cod`. Cancel before delivery restocks and needs no refund. At `deliver` the staff member sends `cashCollectedPaise` equal to `cod.amountDuePaise`; the order's `payment.status` becomes `paid`. Ledger: sale, delivery fee and commission are written at delivery, but entries become settlement-eligible only when the cash is deposited.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/platform/pharmacy-cash?date=` | `PharmacyCashQuery` | `PharmacyCashDay` (per staff member: orders, collected, deposited, outstanding) | `VALIDATION_FAILED`, `FORBIDDEN` |
| POST | `/platform/pharmacy-cash/deposits` | `RecordPharmacyCashDepositRequest` (`amountPaise` equals the outstanding amount) | `PharmacyCashDay` | `VALIDATION_FAILED`, `NOT_FOUND`, `FORBIDDEN` |
| POST | `/platform/pharmacy-orders/:id/cod-refund` | `CodRefundPharmacyOrderRequest` | `PharmacyAdminOrder` (manual refund of collected cash, ledger refund entry) | `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT`, `FORBIDDEN` |

## Pharmacy: stock alerts (contract 6.36.0, PH-65)

Schemas: `pharmacy-alerts.ts`; path: `ENDPOINTS.consolePharmacy.alerts`. Behind `PHARMACY_ENABLED`. Needs the `products` permission (owner, manager, pharmacist); a non-member or staff without it get `FORBIDDEN`. Only active products. Nothing beyond what the product list shows.

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| GET | `/console/workspaces/:id/pharmacy/alerts` | none | `PharmacyAlerts`: `today` (IST), `lowStockCount`, `expiringCount` (full counts), `lowStock` and `expiring` (first 20 each: product id, name, stock, and threshold or nearest expiry). Low stock = stock at or below `lowStockAt` (so out of stock too). Expiring = a batch with stock left that is expired or expires within 30 days (`PHARMACY_EXPIRY_ALERT_DAYS`, today included). | `FORBIDDEN`, `UNAUTHENTICATED` |

A daily job (about 08:00 IST) emails the owner and staff with `products` the two counts (template `pharmacy_stock_alerts`), once per shop per day, never for a suspended shop or when both counts are 0.

## Pharmacy: delivery fee by distance (contract 6.39.0, PH-100)

The delivery fee is set by Doqto admin, by distance. One platform-wide list of slabs replaces each shop's own fee. Assumptions (to confirm): Doqto keeps the fee; free-delivery-above and minimum order stay per shop; pickup has no fee.

- `PharmacyDeliveryFeeSlab {upToKm, feePaise}`: integer paise, a slab includes its `upToKm`. `PharmacyDeliveryFeeSlabsSchema`: 1 to 20 slabs, `upToKm` strictly ascending, max 100 km. The last slab is the maximum delivery distance: beyond it `NOT_SERVICEABLE` with `reason: outside_radius`.
- `GET/PUT /platform/pharmacy-delivery-fees` (admin only, PUT audit-logged as `pharmacy.delivery_fees_set`). Body `SetPharmacyDeliveryFeesRequest {slabs, reason}` where `reason` is at least 5 characters; answer `PharmacyDeliveryFees {slabs, updatedAt, updatedBy}`. The audit stores the slabs before and after plus the reason. Orders already placed keep the fee stored on them. Before an admin saves, one default slab applies (`DEFAULT_PHARMACY_DELIVERY_SLABS`). There is no public read; the bill carries the resolved fee.
- `resolvePharmacyDeliveryFee(slabs, distanceKm)` returns `{feePaise, slabIndex, distanceKnown}` or `null` (too far). A `null` distance uses the first slab with `distanceKnown: false`.
- Distance is the straight line (haversine) from the shop `location` to the address `location`. An address saved without `location` is geocoded server-side (short timeout); if still unknown, the first slab is used.
- `GET /me/pharmacy-cart?addressId=` (additive): the server resolves the fee for that saved address. `PharmacyCart.delivery` (`PharmacyCartDelivery {distanceKm, distanceKnown, deliverable}`) is `null` without an address; with a too-far address `deliverable` is false and `blockers` has `outside_radius`. Without `addressId` the delivery fee in the bill is the first-slab ("from") fee. Checkout resolves the fee from the order's `addressId`; the client total is only compared (`PRICE_CHANGED`).
- `computePharmacyBill(lines, shop, fulfilment, deliveryFeePaise?)`: the optional override replaces the shop fee. Shop cards and pages keep `deliveryFeePaise` and now mean "from" (first slab). The shop settings PUT still accepts `delivery.feePaise` but ignores it.

## Changelog

- **6.40.0** (2026-11-29, cash on delivery, PH-101): `cod` is now accepted at checkout (delivery only, at most `PHARMACY_COD_MAX_PAISE` = Rs 2,000 placeholder, shop `codEnabled`). `PharmacyOrder`, `PharmacyShopOrder` and `PharmacyAdminOrder` gain optional `cod` (`amountDuePaise`, `cashStatus` pending/collected/deposited, `cashCollectedPaise`, `collectedAt`, `depositedAt`; no staff ids). `CreatePharmacyOrderResponse.payment` is `null` for COD (the order is already `placed`). `DeliverPharmacyOrderRequest` gains `cashCollectedPaise` (required for COD and equal to the amount due). New `pharmacy-cash.ts`: `GET /platform/pharmacy-cash?date=`, `POST /platform/pharmacy-cash/deposits`, `POST /platform/pharmacy-orders/:id/cod-refund`. Additive; no new error codes. A COD order is `placed` at checkout with `payment.method` `cod` and `payment.status` `pending`; it becomes `paid` when staff record the cash at delivery.
- **6.39.0** (2026-11-29, delivery fee by distance, PH-100): `pharmacy-delivery-fee.ts` (slab schemas, `resolvePharmacyDeliveryFee`, `PharmacyDeliveryFees`), `ENDPOINTS.platform.pharmacyDeliveryFees`, `PharmacyCartQuery.addressId`, `PharmacyCart.delivery`, blocker `outside_radius`, `computePharmacyBill` optional fee override.
- **6.38.0** (2026-11-29, shop pickup, PH-102): the pickup markers are gone; pickup is built. `PHARMACY_PICKUP_WINDOW_HOURS` (48), `PHARMACY_PICKUP_CODE_LENGTH` and `PHARMACY_PICKUP_CODE_ATTEMPTS` (6 digits, 5 tries), `PickedUpPharmacyOrderRequest` (`{ code }`). `system` may now move `ready_for_pickup` to `cancelled` (the expiry). `isPharmacySettlementEligible` is true for `picked_up` too. `PharmacyOrder.pickupCode` shows only while `ready_for_pickup` and gains `pickupBy`; `PharmacyShopOrderRow` gains optional `fulfilment`; `PharmacyShopOrder` gains optional `pickupAttemptsLeft`, `pickupLocked` and `pickupBy` (never the code). Additive except the settlement and table changes.
- **6.37.0** (2026-11-29, pharmacy support orders, PH-55): `PharmacyAdminOrder.support` (optional, no ids or keys): `paymentAttempts`, `paidPaise`, `refunds[]` (amount, status, reason, at), `ledger[]` (type, signed amount, at), `invoiceNumber`. Additive.
- **6.36.0** (2026-11-29, pharmacy stock alerts, PH-65): `pharmacy-alerts.ts` and `ENDPOINTS.consolePharmacy.alerts`: low-stock and expiring-soon products for the console dashboard. Additive.
- **6.35.0** (2026-11-28, pharmacy commission and suspension, PH-64): `pharmacy-admin-controls.ts` (`SetPharmacyCommissionRequest`, `PharmacyCommissionChange`, `PharmacyCommissionHistory`, `SuspendPharmacyRequest`) and routes `platform.pharmacyCommission`, `pharmacyCommissionHistory`, `pharmacySuspend`, `pharmacyReinstate`. Additive optional fields: `PharmacyShop.suspension` (new `PharmacySuspension` in `pharmacy.ts`), `AdminPharmacySummary.suspended`, `AdminPharmacyDetail.suspension` and `commissionPercent`.
- **6.34.0** (2026-11-28, pharmacy settlements, PH-62): `pharmacy-settlements.ts`, `ENDPOINTS.platform.pharmacySettlements*` and `ENDPOINTS.consolePharmacy.settlement*`: statements per shop and period from the ledger, paid with a payout reference, a CSV payout list, and the shop's own statements (owner only). Additive.
- **6.33.0** (2026-11-28, admin order fields, PH-52): additive optional fields on the Doqto-side order: `PharmacyAdminOrder` gains `dispatchedAt`, `deliveredAt` and `otpLocked`; `PharmacyAdminOrderRow` gains `patientPhone` (for the call link, Doqto staff only), `dispatchedAt`, `deliveredAt` and `otpLocked`. The delivery OTP, its hash and the gateway and payment ids still never appear.
- **6.32.0** (2026-11-28, pharmacy revenue, PH-61): `pharmacy-revenue.ts` and `ENDPOINTS.consolePharmacy.revenue`: sales by day, week or month from the ledger, top products, category split, ended orders, commission and what Doqto owes the shop. Owner and manager only. Additive.
- **6.31.0** (2026-11-28, pharmacy partial fill and problems, PH-51): `pharmacy-cases.ts` (disputes) and, in `pharmacy-orders.ts`, `PharmacyPartialFill`, `PharmacyDisputeSummary`, `MarkPharmacyItemUnavailableRequest`, `PHARMACY_PROBLEM_WINDOW_HOURS`, `PHARMACY_PARTIAL_FILL_WINDOW_MINUTES`. Routes: shop `orderUnavailable`; patient `partialFillAccept` and `partialFillDecline`; platform `pharmacyDisputes`, `pharmacyDispute`, `pharmacyDisputeResolve`. Additive optional fields: `items[].unavailable`, `partialFill` and `dispute` on the patient, shop and admin order. `PHARMACY_PROBLEM_KINDS` moved up in the file (same values).
- **6.30.0** (2026-11-28, pharmacy invoices, PH-63): `pharmacy-invoices.ts`, `ENDPOINTS.myPharmacyOrders.invoice`, `consolePharmacy.orderInvoice` and `gstExport`. A PDF tax invoice per delivered order with a gap-free number per shop and financial year, and a monthly GST sales CSV with refund credit lines. Additive.
- **6.29.0** (2026-11-27, pharmacy fulfilment, PH-50): `ENDPOINTS.platform.pharmacyOrderUnlockOtp` and `POST /platform/pharmacy-orders/:id/unlock-otp` (`PharmacyReasonRequest`): an admin unlocks the delivery OTP after it locked at 5 wrong codes. The platform routes for list, one, out-for-delivery, deliver and cancel are now served. Additive.
- **6.28.0** (2026-11-27, pharmacy order payment, PH-44): `ENDPOINTS.myPharmacyOrders.payRetry` and `POST /me/pharmacy-orders/:id/pay/retry` (no body; returns `CreatePharmacyOrderResponse`): a failed or abandoned online payment can be tried again while the order is `payment_pending` and inside `PHARMACY_PAYMENT_WINDOW_MINUTES`; the open gateway order is reused, a new one is made after a failed payment. A payment captured after the order expired or was cancelled is refunded automatically and never reopens the order. Additive.
- **6.27.0** (2026-11-26, pharmacy contract v3, PH-40): `pharmacy-orders.ts`: `PHARMACY_ORDER_STATUSES`, `PHARMACY_ORDER_ACTORS` (`patient`, `shop`, `doqto_delivery`, `system`), the transition table and `canTransition`, `nextPharmacyStatuses`, `isTerminalPharmacyStatus`, `isPharmacySettlementEligible` (only `delivered`); address schemas (`/me/addresses`, up to 10, one default, 6-digit PIN code); checkout (`CreatePharmacyOrderRequest`, header `Idempotency-Key`, `online` only, `cod` reserved and refused), `PharmacyOrder` (price, address and shop copies, bill, payment, history, delivery OTP only while out for delivery), lists, patient cancel and report-problem, shop order routes (accept, reject, pack, dispatch, cancel) and Doqto delivery routes (out-for-delivery, deliver with the OTP, cancel). New error codes `OUT_OF_STOCK`, `PRICE_CHANGED`, `NOT_SERVICEABLE`, `BELOW_MINIMUM`, `SHOP_CLOSED` with typed `details`. Pickup (`ready_for_pickup`, `picked_up`, `pickupCode`, two routes) is marked pending owner decision. Additive; the routes arrive with PH-41, PH-43 to PH-46 and PH-50.
- **6.26.0** (2026-11-26, pharmacy admin, PH-23): `pharmacy-admin.ts` and `ENDPOINTS.platform.pharmacies*`. The Doqto team lists pharmacies, reads a shop's licence, GST and pharmacist details, and hides or restores any product with a reason. `PharmacyProduct` gains an optional `adminHidden` (`reason`, `at`) for the shop's console. Additive.
- **6.25.0** (2026-11-26, pharmacy staff roles, PH-22): `PERMISSIONS_BY_KIND.pharmacy` is now `orders`, `products` (stock and CSV import too), `categories`, `dispatch`, `shopProfile` (shop profile) and `shopSettings` (delivery, hours, pickup, cash on delivery). New `PHARMACY_ROLES` (`manager`, `pharmacist`), `PHARMACY_ROLE_PERMISSIONS` (the bundles the console offers when adding staff) and `PHARMACY_OWNER_ONLY_PERMISSIONS` (`revenue`, `settlements`, `bank`: never granted). There is no shop delivery role (Doqto delivers). Console pharmacy routes check these permissions instead of owner-only: shop `GET` any member, `PUT /shop` `shopProfile` or `shopSettings`, `PUT /shop/open` `orders` or `products`, categories `categories`, products, stock and import `products`; a missing permission is `FORBIDDEN`. Staff saved with the old three permissions keep them.
- **6.24.0** (2026-11-26, pharmacy contract v2, PH-30): `pharmacy-public.ts`, `ENDPOINTS.pharmacies`, `pharmacyProduct`, `myPharmacyCart*`. Public shop card and page, product card and detail, shop and product search queries, the patient's cart (lines with price, availability and issue, the bill, checkout blockers), cart requests and the `CONFLICT` details a client can resolve with `replace: true`, and the shared bill rules. No commission, payment or boost field in any public shape. Additive; the routes arrive with PH-31 to PH-33.
- **6.23.0** (2026-11-26, pharmacy contract v1, PH-10): `pharmacy.ts` and `ENDPOINTS.consolePharmacy`. Schemas and types for the shop profile, opening hours (no overlap on a day), delivery settings (PIN codes or a radius above 0, fee, free-above, minimum order, ETA, cut-off), categories, products (every field of the data model; price at most the MRP; money in paise), stock adjustments and movements, product images and the CSV import result; `applyPharmacyStockDelta` and `pharmacyStockFlags`. Additive; the routes are documented in "Pharmacy console" above and arrive with PH-13 to PH-17.
- **6.22.0** (2026-11-15, find a doctor, complete): `GET /doctors` takes `sort` (`best` default, `nearest` needs `near`, `rating`, `fee`; there is no sort by payment and an unknown value is `400`), `maxFee` (paise), `language`, `gender`, `minExperience` (years) and `availableToday=true` (hours today and not on leave). Filters combine; every order ends on the id so pages never repeat or skip. `GET /me/favourites`, `PUT` and `DELETE /me/favourites/:doctorId` keep a patient's private list of saved doctors (up to `FAVOURITES_MAX` = 100; both writes are safe to repeat; only listed doctors can be saved; saves are never counted or used for ranking); `GET /me/export` now includes `favourites`. Public: `GET /facilities` (city, `q` by name, type, area, street, state or PIN), `GET /facilities/:slug` (the page: places, and listed doctors with active links and their titles; no review of the clinic itself) and `GET /search?q=` (hospitals and clinics, and doctors, each up to `SEARCH_GROUP_MAX`). A doctor profile's `clinics[]` may carry `facility: { slug, name }` for a place that belongs to a listed Hospital / Clinic. Fix: `ratingSummary` on search cards and profiles was copied from a database sub-document and came back without its numbers for doctors with five or more reviews.
- **6.21.0** (2026-11-15, search to link): `GET /console/workspaces/:id/affiliations/candidates?q=` finds who this service can link with: a Hospital / Clinic gets listed doctors (by name, city, speciality or the `DR-…` ID, `Dr` in front of a name is ignored), a doctor gets listed Hospitals / Clinics (by name, area, city or state). Words narrow the result; fewer than `AFFILIATION_SEARCH_MIN` (2) characters returns nothing; at most 8 come back. Each match (`AffiliationCandidate`) carries `ref` (what to send as `doctor` or `facility` on `POST …/affiliations`) and the open link, if any (`link`, `byYou`). Same permission as creating a link. Nothing else changed.
- **6.20.1** (2026-11-15, a doctor at several places): `GET /console/workspaces/:id/places` lists a doctor service's places (their own, then clinics they work at, `DoctorPlace[]`). The doctor's schedule (`GET/PUT .../schedule`), day sheet (`GET .../appointments`), walk-in (`POST .../appointments`), `queue/next` and `PUT .../status` take an optional `placeId` (query or body); without it they work on the doctor's own place, as before. A `placeId` that is neither the doctor's own place nor an active link is `NOT_FOUND`. Hours are set per place and never copied between them.
- **6.20.0** (2026-11-15, doctors at a Hospital / Clinic): `affiliations` link a doctor to a Hospital / Clinic's place. Under `/console/workspaces/:id/affiliations` (the doctor service or the Hospital / Clinic service; the caller's side decides what is allowed): `GET` the links (`Affiliation[]` and `side`), `POST` (a clinic with `doctor` = the full doctor id or the short `DR-…` ID and an optional `title`; a doctor with `facility` = the clinic's page slug), `POST …/:id/respond` (`accept` or `decline`, by the side that did not start it), `POST …/:id/end` (either side, any time; also withdraws a pending one), `PATCH …/:id` (the clinic changes `title`; the doctor changes `frontDesk`, one of `none`, `view`, `queue`, `manage`, default `none`). Only an approved, listed doctor and an approved, listed Hospital / Clinic can be linked; a link is `invited`, `requested`, `active`, `declined` or `ended` and is never deleted. A doctor's places shown to patients are their own place plus the places of active links, recomputed on every change. An invitation that meets the doctor's own request (or the reverse) activates the link. Ending a link never cancels existing bookings.
- **6.19.0** (2026-11-15, the Hospital / Clinic service): service kind `facility` (`WORKSPACE_TYPES`: `doctor`, `facility`, `lab`, `pharmacy`), shown as Hospital / Clinic. Its form is `facilityName`, `facilityType` (`clinic`, `polyclinic`, `hospital`, `nursing_home`), `registrationNumber`, `registrationAuthority`, `address`, optional `area`, `city`, `state`, `pincode`, `phone` and optional `about`. Staff permissions: `frontdesk`, `doctors`, `reviews`. Approval publishes a listing and one place; sending back or suspending unlists it; its page address never changes. Profile edits (and one photo) wait for the Doqto team like a doctor's; `ProfileChangeSummary` gains `kind`. New public shapes in `facilities.ts` (`FacilityListItem`, `FacilityProfile`, `SearchResponse`).
- **6.18.0** (2026-11-15, the doctor service is called `doctor`): the service kind `clinic` is now `doctor` (`WORKSPACE_TYPES` is `doctor`, `lab`, `pharmacy`), in `ConsoleAccount.workspaces[].kind`, the application and admin lists, and `PERMISSIONS_BY_KIND`. A Hospital / Clinic with several doctors will be a separate kind later. For one release, requests that send `kind: 'clinic'` (`POST /console/applications`, `GET /platform/applications?kind=`) are accepted and mean `doctor`; responses always say `doctor`. A migration renames stored services. The legacy `/clinic/...` API routes for clinic managers, and `kind`-free fields such as a booking's `clinicId` (the place), are unchanged.
- **6.19.0** (2026-11-15, admin-approved reviews and doctor reply): every new review starts `held_for_review` and is public only after an admin approves it (`POST /platform/reviews/:id/approve`, `/reject` with `RejectReviewRequest`; `GET /platform/reviews?state=held_for_review|reported` returns `AdminReviewList`). `MyReview` gains `rejection` and `reply`. The doctor reads `GET /console/workspaces/:id/reviews` (`DoctorReviewsConsole`: approved reviews plus `pendingCount`) and replies once with `PUT /console/workspaces/:id/reviews/:reviewId/reply` (`ReplyToReviewRequest`, owner only, editable 48 hours, approved reviews only).
- **6.17.1** (2026-11-15, save a report to Records on request): `POST /me/lab-bookings/:id/records` keeps a copy of the booking's report in the patient's Records and returns the `HealthRecord`. It is the way to get a copy of a report uploaded before 6.17.0, or to bring back a copy the patient deleted (it clears the remembered deletion). Calling it again changes nothing. A booking that is not the patient's, or has no report yet, is `NOT_FOUND`; a full Records list is `CONFLICT`.
- **6.17.0** (2026-11-15, lab reports in Records): when a lab uploads a report for a booking, Doqto keeps a copy in the patient's Records (`kind: 'lab'`, `source: 'lab'`, `labBookingId`), titled with the tests, the lab as the provider and the collection day as the date. The patient sees only their own copy and can delete it like any record; deleting it does not bring it back when the lab replaces the report (the lab booking remembers the choice), and the report stays downloadable from the lab booking. A replaced report updates the existing copy. Reports uploaded before this change are not copied. `HealthRecord` gains optional `source` and `labBookingId`. Nothing is shared with anyone (ADR 0008).
- **6.16.0** (2026-11-14, the lab collector): a staff member who has only the `collection` permission (no `bookings`, no `reports`) sees and works only the pickups assigned to them, and cannot assign a collector (`FORBIDDEN`); an action on another pickup is `NOT_FOUND`. `POST .../lab/bookings/:id/progress` accepts a new step `arrived` (notes `arrivedAt`, the booking stays `accepted`) and `no_show` ("could not collect") now needs a `reason` of 3 to 200 characters, shown to the patient as `rejectReason`; a reason with any other step is refused. `LabConsoleBooking` gains an optional `arrivedAt`. Additive except the `no_show` reason.
- **6.15.2** (2026-11-09): `ChatThread` gains an optional `photoUrl` (the doctor's approved photo, patient view only) for the chat list and the chat header. Additive.
- **6.15.1** (2026-11-09): `MyAppointment.doctor` gains an optional `photoUrl` (the doctor's approved profile photo, or `null`), so the patient's appointment cards and the next-visit card can show it. Additive.
- **6.15.0** (2026-11-09, the doctor's profile): the owner of an approved clinic service edits what patients see, in the console. `GET /console/workspaces/:id/profile` returns `MyProfile` (the approved `current` profile and photo, the `pending` change if any, and whether the profile is `listed`). `PUT .../profile` takes the whole clinic form (`{ profile }`, the same checks as the application) and keeps it as a pending change; `PUT .../profile/photo` (multipart `file`, JPEG, PNG or WebP, 2 MB) keeps a new photo as part of the pending change; `DELETE .../profile` withdraws the pending change. Patients keep seeing the approved profile: nothing reaches search or the doctor page until the Doqto team approves. A save that changes nothing is `VALIDATION_FAILED`. The team: `GET /platform/profile-changes` (waiting changes, oldest first), `GET /platform/profile-changes/:id` (`current` next to `proposed`) and `POST /platform/profile-changes/:id/decision` (`approve`, or `reject` with a note of 5+ characters); approving updates the doctor and clinic records patients read (and the photo), rejecting keeps the old profile and the doctor sees the note and can edit again. Decisions are written to the audit log. A change that was already decided or withdrawn is `CONFLICT`/`NOT_FOUND`.
- **6.14.0** (2026-11-09, chat with the doctor): one conversation per booking, text only (`chat.ts`). Patients: `GET /chats` (their conversations), `GET /chats/:appointmentId?after=` (the thread and its messages; reading marks the doctor's messages read), `POST /chats/:appointmentId` (`{ text }`, 1 to 1000 characters). The doctor: the same three under `/console/workspaces/:id/chats`, for the owner of the approved clinic service, only for that doctor's bookings. A thread exists once the doctor has accepted the booking (`confirmed`, `checked_in`, `in_consult`, `completed`); it can be written to until 7 days after the visit (`open`), then it is read-only. A booking that was cancelled or not yet accepted has no chat (`NOT_FOUND`); a closed thread refuses new messages with `CONFLICT`. A message from another patient's or doctor's booking is `NOT_FOUND`. Sending is limited to 30 a minute. Deleting a patient account deletes their messages.
- **6.13.0** (2026-11-09, the visit day in the console): the queue actions of the existing clinic console, for the owner of an approved clinic service, with the clinic and doctor taken from the service in the path (never from the body): `POST /console/workspaces/:id/queue/check-in` (visit code or OTP), `POST .../queue/next`, `POST .../queue/:appointmentId/send-otp`, `.../no-show`, `.../move`, `PUT /console/workspaces/:id/status` (the doctor's live status; `running_late` needs `delayMinutes`) and `POST /console/workspaces/:id/appointments` (a walk-in or a booking taken by phone or WhatsApp). Responses are the existing `QueueActionResponse`, `DoctorStatus` and `DaySheetItem`. A booking of another doctor is `NOT_FOUND`; a body that names `clinicId` or `doctorId` is refused. The queue order, the visit-code and OTP rules and the turn-near alerts are unchanged.
- **6.12.0** (2026-11-09, a moved booking needs the doctor again): `POST /appointments/:id/reschedule` on a `confirmed` booking now sets its status back to `pending_confirmation` (it was left `confirmed` before), drops the old visit code, and keeps the paid fee. The doctor has to accept the new time with the usual confirm; that creates a new visit code and sends it to the patient. A booking that was already waiting just stays waiting at its new time. The old slot is freed at once and the new one is held. `DaySheetItem` gains an optional `rescheduled` (true when the patient moved it at least once) so the doctor can tell a changed booking from a new one. The old "your confirmation was sent again" message after a move is gone.
- **6.11.0** (2026-11-09, upcoming bookings): `GET /console/workspaces/:id/appointments/upcoming` returns the accepted bookings (`confirmed`, `checked_in`, `in_consult`) from today on, on any date, earliest first (`DaySheetItem[]`, up to 200), with the same access rules as the other booking routes. A booking leaves `waiting` when accepted and shows here.
- **6.10.0** (2026-11-09, bookings in the console): `GET /console/workspaces/:id/appointments?date=` (one day of the approved clinic's bookings, today by default, the existing `DaySheetResponse`), `GET /console/workspaces/:id/appointments/waiting` (paid bookings on any date waiting for the doctor, `DaySheetItem[]`) and `POST /console/workspaces/:id/appointments/:appointmentId/confirm` (accepts a paid booking: creates the visit code and tells the patient; the existing `ConfirmAppointmentResponse`). Same access rules as the schedule: a member of an approved clinic service; `FORBIDDEN` before approval, `NOT_FOUND` for a lab, a non-member, or another doctor's booking. The owner account of an approved clinic now counts as the clinic's manager in the existing clinic services, so the same rules (visit code, WhatsApp confirmation) apply.
- **6.9.0** (2026-11-09, schedule from the console): `GET /console/workspaces/:id/schedule` and `PUT /console/workspaces/:id/schedule` read and replace the weekly hours (the existing `Schedule` and `PutScheduleRequest` shapes, with the same rules: no overlapping sessions, valid times) of an approved clinic or doctor service, for its members. A service that is not approved gets `FORBIDDEN`, a lab or pharmacy and anyone not a member get `NOT_FOUND`. A newly listed doctor has no schedule, so patient slots are empty (`scheduled: false`) until it is saved; saving it is what opens booking.
- **6.8.0** (2026-11-09, applicants can read the reason): `Workspace` gains `reviewNote` (`string | null`), the note Doqto wrote when sending an application back or rejecting it; the console shows it on the services panel and above the form being fixed. Migration `0012` sends clinic applications that were approved before the clinic form asked for the registration year, state and PIN code back for changes with a note saying so, because they could not be put on the patient site.
- **6.7.0** (2026-11-09, publishing to the patient site): approving a `clinic` application now creates (or updates) the doctor and clinic records that patient search reads, so the doctor appears in `GET /doctors` and `GET /doctors/:slug`. The clinic form gains three required fields, `registrationYear`, `state` and `pincode` (a 6-digit PIN), because the patient listing needs them. Approving an application that lacks them is refused with `VALIDATION_FAILED` (`details.issues` lists the paths) and it stays `pending`; the team sends it back for changes instead. Sending back (`request_changes`) or rejecting an application that is already `verified` is now allowed and takes the doctor off the site (`isListed` false); an already sent-back or rejected one cannot be decided again until the applicant resubmits (`CONFLICT`). Labs and pharmacies have no patient-facing list yet. The booking fee of a listing from an application is the platform minimum (₹10) until it is set; a listing from an application has no patient-side user and needs no uploaded registration scan (the team checked the details).
- **6.6.0** (2026-11-09, admin merged into the console): the separate team sign-in is removed (`/platform/auth/*` and the `doqto_pt` / `doqto_prt` cookies and `admin` token audience are gone). The Doqto team signs in with `POST /console/auth/login` like everyone else; `ConsoleAccount` gains `platformRole` (`admin` or `null`). `/platform/applications*` accept a console session and require the `admin` role, checked in the database on every request: a signed-in provider gets `FORBIDDEN` (403), no session or a patient token gets `UNAUTHENTICATED` (401). Nothing else changes.
- **6.5.0** (2026-11-09, admin console; sign-in part superseded by 6.6.0): `platform.ts`. The Doqto team signs in at `/platform/auth/*` (`login`, `refresh`, `logout`, `me`) with an email or phone and a password; only accounts that were given the admin role by hand (`admin:create`) can, and anyone else gets the same `INVALID_CREDENTIALS` as a wrong password. Own cookies (`doqto_pt`, `doqto_prt`) and token audience (`admin`); the role is checked on every request, so removing it takes effect at once. `GET /platform/applications?status=&kind=` lists submitted applications (newest first, drafts are not listed) with `counts` per status; `GET /platform/applications/:id` returns one in full with the other services of the same business; `POST /platform/applications/:id/decision` approves (`verified`), sends back (`changes_requested`) or rejects, needing a note of 5+ characters unless approving; only a `pending` application can be decided (`CONFLICT` otherwise); every decision is written to the audit log. An authenticator-code step is not built yet.
- **6.4.0** (2026-11-09, application form): `POST /console/applications` applies for one or more services at once, each with its form answers (`unit-forms.ts`: `UNIT_FORMS` lists the fields per kind, `checkUnitProfile` checks them; the console and the API use the same list). Every form is checked first and nothing is saved unless all pass (`VALIDATION_FAILED`, issue paths like `lab.registrationNumber`). Each service becomes a `pending` unit; one that is `pending`, `verified` or `suspended` cannot be applied for again (`CONFLICT`), one `draft` or `changes_requested` can be resubmitted. `POST /console/workspaces` is removed; `GET /console/workspaces/:id` returns `WorkspaceDetail` (with the form answers). Only a `verified` service opens a dashboard.
- **6.3.0** (2026-11-09, plain sign-up): registering asks for no service (`services` is not accepted); it creates the account and its organization only. After signing in the owner sets up each service with `POST /console/workspaces` (`clinic`, `lab` or `pharmacy`, once each; a draft unit). `ConsoleAccount` has no `accountType`; it has `workspaces` (`Workspace`: unit id, organization id, kind, name, approval `status`, member `role`). New `GET/POST /console/workspaces` and `GET /console/workspaces/:id` (a unit only for its members). Unit statuses: `draft`, `pending`, `changes_requested`, `verified`, `rejected`, `suspended`; only `verified` is listed on the patient site.
- **6.1.0** (2026-11-09, console sign-in): `console-auth.ts`. Doctors, clinics, labs and pharmacies sign in at `/console/auth/*` with a phone or email and a password, confirmed once with a 6-digit code: `register`, `verify`, `resend`, `login`, `forgot-password`, `reset-password`, `refresh`, `logout`, `me`. Own cookies (`doqto_ct`, `doqto_crt`) and a token audience (`aud: console`), so a console token never opens a patient route and the other way round. New error codes `INVALID_CREDENTIALS` and `CONTACT_NOT_VERIFIED`. Patient auth (`/auth/*`) is unchanged.
- **6.0.0** (2026-10-21, patient completion): the patient routes are implemented in the API. New or changed in the contract: `GET /doctors` takes no required filter (city, near, name and specialty are all optional; an empty search lists everyone) and its page carries `total` (`DoctorSearchPageSchema`); `MyAppointment.order` (the payment order of a booking that is still `pending_payment`); `MyNotification.read` and `.appointmentId`, `GET /me/notifications` now works in every mode, plus `GET /me/notifications/unread-count` and `POST /me/notifications/read`; `POST /auth/logout-all`; health records (`records.ts`: `GET/POST /me/records`, `GET /me/records/:id/file`, `DELETE /me/records/:id`). Everything else in v3 to v5 (slots, booking, payments, doctor confirm, cancel, reschedule, reviews, export, delete, push, transparency) is served by the API as specified.

- **2.1.0** (2026-10-10, BE-21): notifications (`MyNotification`, `AdminNotification`, queries, statuses, channels, `WHATSAPP_ALERTS_PER_DAY`), `/me/notifications` and `/admin/notifications`. Additive.
- **2.0.0** (2026-10-10, BE-12): contract v2. Admin: `AdminDoctorDetail.reviewToken`, required in `VerifyDoctorRequest` (RD BE-09 blocker); `phone` nullable and `specialties` typed in admin shapes; queue ordered by submission. `DoctorSearchQuery` rejects unknown keys. Geocode is for doctors and clinic staff only. Schedules (`PutScheduleRequest`, `Schedule`), day sheet, manual and walk-in entries, check-in by visit code or OTP, queue next / no-show / move, status update, public status, appointment position. `DoctorStatus` is final: `updatedAt` is now nullable (no status set today). Review fixes: `near` checked against India bounds (`parseNear`, `NEAR_MESSAGE`); read-only staff get `staff: []` on clinics; refresh race behaviour; `PATCH /me` and OTP 503 errors documented. Package version now follows the contract version.

- **1.0.0** (2026-10-10, BE-05): contract v1. Doctor onboarding, private and public profiles, uploads, clinics and staff, geocode, admin verification queue and decision, search query, `SPECIALTIES`, `LatLngSchema`, `ClinicPrivate`. `DoctorListItem`/`DoctorProfile` specialties are now `SpecialtyKey`s.
- **0.2.0** (2026-10-10, BE-04, RD BE-02 should-fix): tokens appear in JSON only for `X-Doqto-Client: mobile` (`CLIENT_HEADER`, `MOBILE_CLIENT`); `accessToken`/`refreshToken` now optional in `TokenPair`; `AccessTokenClaims.roles` uses `RoleSchema`; `WHATSAPP_CONSENT_VERSION`; package `source` export condition; verify rate limit documented.
- **0.1.0** (2026-10-10, BE-02): first contract. Auth, `/me`, health, error envelope, pagination, enums, placeholder read shapes.

## Platform team

Schemas live in `platform-team.ts`. Manage routes require `team.manage`. Preview and accept are public.

| Method | Path |
| --- | --- |
| `GET` | `/platform/team` (`role`, `zoneId`, `permission`; any filter returns active accounts only) |
| `PUT` | `/platform/team/:id` |
| `POST` | `/platform/team/:id/disable` |
| `POST` | `/platform/team/invites` |
| `POST` | `/platform/team/invites/:id` (resend) |
| `DELETE` | `/platform/team/invites/:id` |
| `GET` | `/platform/team/invites/preview?token=` |
| `POST` | `/platform/team/invites/accept` |

A refused invite, role change, or disable is `409 CONFLICT`. Branch on `details.reason`: `INVITE_USED`, `INVITE_EXPIRED`, `INVITE_CANCELLED`, `INVITE_PENDING`, `IDENTIFIER_TAKEN`, `LAST_SUPER_ADMIN`, `OPEN_DELIVERIES`, `NOT_A_DELIVERY_PERSON`, `SAME_PERSON`, `ALREADY_DISABLED`, `ORDER_CHANGED`. `OPEN_DELIVERIES` also sends `details.orders` (`{ id, number }[]`) and nothing else about the order. An unknown token or member is `404 NOT_FOUND`. Disable with no open delivery rejects `release` and `reassignTo` as `400 VALIDATION_FAILED`. Sending both is the same `400`.
