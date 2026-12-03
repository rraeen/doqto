/**
 * Paths of every endpoint in the contract, relative to the `/api/v1` prefix.
 * The web app's API client and the MSW mocks use these instead of string literals.
 */
export const API_PREFIX = '/api/v1';

export const ENDPOINTS = {
  health: '/health',
  /** `GET` (public, AD-06): the patient support phone and email the team has set. */
  supportContact: '/support-contact',
  auth: {
    otpRequest: '/auth/otp/request',
    otpVerify: '/auth/otp/verify',
    refresh: '/auth/refresh',
    logout: '/auth/logout',
    /** `POST`, signed in: ends the session on every device. */
    logoutAll: '/auth/logout-all',
  },
  /** Sign-in for doctors, clinics, labs and pharmacies (the console app). */
  consoleAuth: {
    register: '/console/auth/register',
    verify: '/console/auth/verify',
    resend: '/console/auth/resend',
    login: '/console/auth/login',
    refresh: '/console/auth/refresh',
    logout: '/console/auth/logout',
    forgotPassword: '/console/auth/forgot-password',
    resetPassword: '/console/auth/reset-password',
    me: '/console/auth/me',
    /** `POST`, signed in: choose a new password (a staff member's first step). */
    changePassword: '/console/auth/change-password',
  },
  /** The Doqto team's review of provider applications (needs the admin role). */
  platform: {
    me: '/platform/me',
    /** `GET`: order totals by day. Counts and money only. */
    reportsTotals: '/platform/reports/totals',
    /** `GET`: the same totals, one row per zone. */
    reportsZones: '/platform/reports/zones',
    /** `GET`: providers by kind and status, within the caller's zones (AD-07). */
    reportsProviders: '/platform/reports/providers',
    /** `GET`: bookings, time to answer and expired share, by lab and by zone (LB-24). */
    reportsLabs: '/platform/reports/labs',
    applications: '/platform/applications',
    application: (id: string) => `/platform/applications/${id}`,
    decision: (id: string) => `/platform/applications/${id}/decision`,
    /** Changes doctors made to their profile, waiting for approval. */
    profileChanges: '/platform/profile-changes',
    profileChange: (id: string) => `/platform/profile-changes/${id}`,
    profileChangeDecision: (id: string) => `/platform/profile-changes/${id}/decision`,
    /** `GET`: reviews waiting for approval (`?state=held_for_review|reported`). */
    zones: '/platform/zones',
    zone: (id: string) => `/platform/zones/${id}`,
    /** `GET`: shops whose PIN code is not in a zone. Super admin only. */
    zonesUnassigned: '/platform/zones/unassigned',
    /** `PUT`: a super admin sets or clears a shop's zone. */
    zoneShop: (unitId: string) => `/platform/zones/shops/${unitId}`,
    reviews: '/platform/reviews',
    reviewApprove: (id: string) => `/platform/reviews/${id}/approve`,
    reviewReject: (id: string) => `/platform/reviews/${id}/reject`,
    /** `GET/PUT`: the platform-wide delivery fee slabs by distance (admin only, PH-100). */
    pharmacyDeliveryFees: '/platform/pharmacy-delivery-fees',
    /** `GET`: pharmacy orders for Doqto delivery and support (`?status=&q=&cursor=&limit=`). */
    pharmacyOrders: '/platform/pharmacy-orders',
    /** `GET`: dispatched orders in the caller's zones, oldest first. */
    pharmacyOrderQueue: '/platform/pharmacy-orders/queue',
    /** `GET ?orderNumber=`: delivery people in that order's zone, with their open-order count. */
    pharmacyOrderRiders: '/platform/pharmacy-orders/riders',
    /** `POST`: assign one or more orders that share a zone to one delivery person. */
    pharmacyOrderAssignments: '/platform/pharmacy-orders/assignments',
    /** `POST`: send an assigned order back to the queue. Body needs a reason. */
    pharmacyOrderRelease: '/platform/pharmacy-orders/assignments/release',
    /** `POST`: a delivery person claims a waiting order when claiming is turned on. */
    pharmacyOrderClaim: '/platform/pharmacy-orders/claim',
    /** `GET`: the signed-in delivery person's orders, sorted by area. */
    pharmacyOrderMine: '/platform/pharmacy-orders/mine',
    /** `GET`: today's delivered count and the cash still with this person. */
    pharmacyOrderMyDay: '/platform/pharmacy-orders/my-day',
    /** `GET/PUT`: run size (default 8) and whether riders may claim (default off). */
    pharmacyDispatchSettings: '/platform/pharmacy-orders/dispatch-settings',
    pharmacyOrder: (id: string) => `/platform/pharmacy-orders/${id}`,
    /** `POST`: Doqto delivery picked it up and is on the way (`dispatched` to `out_for_delivery`). */
    pharmacyOrderOutForDelivery: (id: string) => `/platform/pharmacy-orders/${id}/out-for-delivery`,
    /** `POST`: delivered, with the patient's delivery OTP. */
    pharmacyOrderDeliver: (id: string) => `/platform/pharmacy-orders/${id}/deliver`,
    /** `POST`: cancel with a reason (failed delivery, or support); a paid order is refunded. */
    pharmacyOrderCancel: (id: string) => `/platform/pharmacy-orders/${id}/cancel`,
    /** `POST`: a supervisor unlocks the delivery OTP after too many wrong codes (with a reason). */
    pharmacyOrderUnlockOtp: (id: string) => `/platform/pharmacy-orders/${id}/unlock-otp`,
    /** `POST`: could not deliver. The order returns to the dispatcher; cash is unchanged. */
    pharmacyOrderFail: (id: string) => `/platform/pharmacy-orders/${id}/fail`,
    /** `GET`: problem reports on delivered orders (`?status=&cursor=&limit=`). */
    pharmacyDisputes: '/platform/pharmacy-disputes',
    pharmacyDispute: (id: string) => `/platform/pharmacy-disputes/${id}`,
    /** `POST`: close a dispute, with a refund if support decides one. */
    pharmacyDisputeResolve: (id: string) => `/platform/pharmacy-disputes/${id}/resolve`,
    /** `GET`: the settlement statements (`?status=&unitId=&from=&to=&cursor=&limit=`). */
    pharmacySettlements: '/platform/pharmacy-settlements',
    pharmacySettlement: (id: string) => `/platform/pharmacy-settlements/${id}`,
    /** `POST`: make one shop's statement for a period. */
    pharmacySettlementsGenerate: '/platform/pharmacy-settlements/generate',
    /** `POST`: make every shop's statement for a period. */
    pharmacySettlementsGenerateAll: '/platform/pharmacy-settlements/generate-all',
    /** `POST`: mark paid, with the payout reference. */
    pharmacySettlementPay: (id: string) => `/platform/pharmacy-settlements/${id}/pay`,
    /** `GET`: the payout list as CSV. */
    pharmacySettlementsExport: '/platform/pharmacy-settlements/export',
    /** `GET` `?date=`: cash on delivery collected per staff member per day (PH-101). */
    pharmacyCash: '/platform/pharmacy-cash',
    /** `POST`: record the cash a staff member handed in for a day. */
    pharmacyCashDeposits: '/platform/pharmacy-cash/deposits',
    /** `POST`: close the cash day. A difference needs a note. */
    pharmacyCashClose: '/platform/pharmacy-cash/close',
    /** `POST`: a manual refund of cash already collected on a COD order. */
    pharmacyOrderCodRefund: (id: string) => `/platform/pharmacy-orders/${id}/cod-refund`,
    /** `GET`: the pharmacies with their status (`?status=`). */
    pharmacies: '/platform/pharmacies',
    /** `GET`: one pharmacy with its licence details. */
    pharmacy: (unitId: string) => `/platform/pharmacies/${unitId}`,
    /** `GET`: its products (`?q=&hidden=true&cursor=&limit=`). */
    pharmacyProducts: (unitId: string) => `/platform/pharmacies/${unitId}/products`,
    /** `POST` hides a product with a reason; `DELETE` puts it back. */
    pharmacyProductHide: (unitId: string, productId: string) =>
      `/platform/pharmacies/${unitId}/products/${productId}/hide`,
    /** `PUT`: set the shop's commission percent (owner decision D5). */
    pharmacyCommission: (unitId: string) => `/platform/pharmacies/${unitId}/commission`,
    /** `GET`: every change of the commission, newest first. */
    pharmacyCommissionHistory: (unitId: string) =>
      `/platform/pharmacies/${unitId}/commission-history`,
    /** `POST`: suspend the shop with a reason (hidden, no new orders, open orders finish). */
    pharmacySuspend: (unitId: string) => `/platform/pharmacies/${unitId}/suspend`,
    /** `POST`: lift the suspension. */
    pharmacyReinstate: (unitId: string) => `/platform/pharmacies/${unitId}/reinstate`,
    /** `GET`: team members and pending invites. */
    team: '/platform/team',
    teamMember: (id: string) => `/platform/team/${id}`,
    /** `POST`: disable the person. Open deliveries must be released or re-assigned in the same call. */
    teamMemberDisable: (id: string) => `/platform/team/${id}/disable`,
    teamInvites: '/platform/team/invites',
    teamInvite: (id: string) => `/platform/team/invites/${id}`,
    teamInvitePreview: '/platform/team/invites/preview',
    teamInviteAccept: '/platform/team/invites/accept',
    /** `POST`: start authenticator setup. Returns the secret and recovery codes once. */
    totpSetup: '/platform/me/totp/setup',
    /** `POST`: confirm the authenticator with a current code. */
    totpConfirm: '/platform/me/totp/confirm',
    /** `POST`: another super admin clears this person's authenticator. */
    teamMemberTotpReset: (id: string) => `/platform/team/${id}/totp/reset`,
    /** `GET`: who viewed a phone or address. Filter by `accountId` and `day`. */
    viewLog: '/platform/audit/views',
    /** `GET`: who opened or downloaded a lab report. Filter by `day` (IST). */
    reportViews: '/platform/audit/report-views',
    /** `GET ?unitId=&day=`: lab actions for one lab. No test names or phones. */
    labAudit: '/platform/audit/lab',
    /** `GET`: every lab with its monthly partner fee, overdue ones first (LB-33). */
    labFees: '/platform/lab-fees',
    /** `GET` the months of one lab; `PUT` its fee amount and start month. */
    labFee: (unitId: string) => `/platform/lab-fees/${unitId}`,
    /** `POST`: the fee of one month was paid. */
    labFeePay: (unitId: string, month: string) => `/platform/lab-fees/${unitId}/months/${month}/pay`,
    /** `GET`: lab settlement statements (LB-37, `?status=&unitId=&from=&to=&cursor=&limit=`). */
    labSettlements: '/platform/lab-settlements',
    /** `GET`: the payout file (CSV), pending statements by default. */
    labSettlementsExport: '/platform/lab-settlements/export',
    /** `GET`: every lab with what is payable now, awaiting a report, and its commission. */
    labSettlementsLabs: '/platform/lab-settlements/labs',
    /** `POST { unitId, periodTo }` one lab; `generate-all { periodTo }` every lab. */
    labSettlementsGenerate: '/platform/lab-settlements/generate',
    labSettlementsGenerateAll: '/platform/lab-settlements/generate-all',
    labSettlement: (id: string) => `/platform/lab-settlements/${id}`,
    /** `POST { reference }`: the transfer was made. */
    labSettlementPay: (id: string) => `/platform/lab-settlements/${id}/pay`,
    /** `GET` the commission of one lab and its changes; `PUT { percent, reason }` (audited). */
    labCommission: (unitId: string) => `/platform/lab-commissions/${unitId}`,
    /** `GET`: lab bookings for support, in the caller's zones (`?unitId=&status=&day=&cursor=&limit=`). */
    labBookings: '/platform/lab-bookings',
    /** `GET ?reveal=phone|name`: one booking with its timeline. A reveal is logged. */
    labBooking: (id: string) => `/platform/lab-bookings/${id}`,
    /** `GET`: problems patients reported on lab bookings (`?status=&cursor=&limit=`, LB-22). */
    labProblems: '/platform/lab-problems',
    labProblem: (id: string) => `/platform/lab-problems/${id}`,
    /** `POST`: close one with a note. */
    labProblemResolve: (id: string) => `/platform/lab-problems/${id}/resolve`,
    /** `GET`: labs in the caller's zones, with what Doqto has hidden (LB-23). */
    labListings: '/platform/labs',
    labListing: (unitId: string) => `/platform/labs/${unitId}`,
    /** `POST` with a reason: take the lab off the public pages, or put it back. */
    labListingHide: (unitId: string) => `/platform/labs/${unitId}/hide`,
    labListingUnhide: (unitId: string) => `/platform/labs/${unitId}/unhide`,
    /** `POST` with a reason: the same for one test. */
    labTestHide: (unitId: string, testId: string) => `/platform/labs/${unitId}/tests/${testId}/hide`,
    labTestUnhide: (unitId: string, testId: string) =>
      `/platform/labs/${unitId}/tests/${testId}/unhide`,
    /** `GET` `?q=&status=&cursor=`: doctors in the caller's zones (AD-01). */
    doctorListings: '/platform/doctors',
    doctorListing: (id: string) => `/platform/doctors/${id}`,
    /** `POST` with a reason: take a doctor off search and new bookings, or restore them. */
    doctorSuspend: (id: string) => `/platform/doctors/${id}/suspend`,
    doctorRestore: (id: string) => `/platform/doctors/${id}/restore`,
    /** `GET` `?q=&status=&cursor=`: hospitals and clinics in the caller's zones (AD-02). */
    clinicListings: '/platform/clinics',
    clinicListing: (id: string) => `/platform/clinics/${id}`,
    /** `POST` with a reason: take a hospital or clinic off the site and new bookings, or restore. */
    clinicSuspend: (id: string) => `/platform/clinics/${id}/suspend`,
    clinicRestore: (id: string) => `/platform/clinics/${id}/restore`,
    /** `GET` `?status=&day=&cursor=`: appointment payments with totals, owed refunds first (AD-04). */
    payments: '/platform/payments',
    payment: (id: string) => `/platform/payments/${id}`,
    /** `POST { reason }`: send an owed refund to the gateway again. */
    paymentRefundRetry: (id: string) => `/platform/payments/${id}/retry-refund`,
    /** `GET` `?doctorId=&status=&day=&cursor=`: doctor bookings in the caller's zones (AD-03). */
    bookings: '/platform/bookings',
    booking: (id: string) => `/platform/bookings/${id}`,
    /** `POST { reason }`: cancel an upcoming booking and refund the fee in full. */
    bookingCancel: (id: string) => `/platform/bookings/${id}/cancel`,
    /** `GET`/`PUT`: idle minutes (default 30) and how long a rider keeps patient details (default 2 hours). */
    securitySettings: '/platform/security-settings',
    /** `GET`/`PUT { ...values, reason }`: switch status, editable business values, history (AD-06). */
    settings: '/platform/settings',
    /** `GET`: outbox counts by status and channel (AD-05). */
    notificationsSummary: '/platform/notifications/summary',
    /** `GET` `?view=failed|stuck&channel=&cursor=`: messages that did not go out. */
    notifications: '/platform/notifications',
    /** `POST`: one more attempt for a failed message, with a reason. */
    notificationRetry: (id: string) => `/platform/notifications/${id}/retry`,
  },
  /** The services (clinic, lab, pharmacy) an account applied for, with their approval status. */
  consoleWorkspaces: '/console/workspaces',
  /** `POST`: apply for one or more services with their forms. */
  consoleApplications: '/console/applications',
  /** Demo mode only: every service with dummy data, already approved. */
  consoleDevSeedServices: '/console/dev/seed-services',
  consoleWorkspace: (id: string) => `/console/workspaces/${id}`,
  /** `GET`: the doctor's approved reviews and how many wait for approval. */
  consoleReviews: (id: string) => `/console/workspaces/${id}/reviews`,
  /** `PUT`: the doctor's one reply to an approved review. */
  consoleReviewReply: (id: string, reviewId: string) =>
    `/console/workspaces/${id}/reviews/${reviewId}/reply`,
  /** `GET` / `PUT`: the weekly hours of an approved clinic or doctor service. */
  consoleSchedule: (id: string) => `/console/workspaces/${id}/schedule`,
  /** `GET`: one day of an approved clinic's bookings (`?date=`, today by default). */
  consoleAppointments: (id: string) => `/console/workspaces/${id}/appointments`,
  /** `GET`: paid bookings on any date waiting for the doctor to accept. */
  consoleAppointmentsWaiting: (id: string) => `/console/workspaces/${id}/appointments/waiting`,
  /** `GET`: accepted bookings from today on, any date. */
  consoleAppointmentsUpcoming: (id: string) => `/console/workspaces/${id}/appointments/upcoming`,
  /** `POST`: check a patient in (visit code or OTP). */
  consoleQueueCheckIn: (id: string) => `/console/workspaces/${id}/queue/check-in`,
  /** `POST`: finish the patient in consult and call the next one. */
  consoleQueueNext: (id: string) => `/console/workspaces/${id}/queue/next`,
  /** `POST`: send a walk-in patient a check-in code. */
  consoleQueueSendOtp: (id: string, appointmentId: string) =>
    `/console/workspaces/${id}/queue/${appointmentId}/send-otp`,
  consoleQueueNoShow: (id: string, appointmentId: string) =>
    `/console/workspaces/${id}/queue/${appointmentId}/no-show`,
  consoleQueueMove: (id: string, appointmentId: string) =>
    `/console/workspaces/${id}/queue/${appointmentId}/move`,
  /** `PUT`: the doctor's live status that patients see. */
  consoleStatus: (id: string) => `/console/workspaces/${id}/status`,
  /** `POST`: the doctor accepts a paid booking. */
  consoleAppointmentConfirm: (id: string, appointmentId: string) =>
    `/console/workspaces/${id}/appointments/${appointmentId}/confirm`,
  /** `GET` / `PUT` / `DELETE`: the doctor's own profile; the change waits for approval. */
  consoleProfile: (id: string) => `/console/workspaces/${id}/profile`,
  /** `PUT` (multipart `file`): a new profile photo, which also waits for approval. */
  consoleProfilePhoto: (id: string) => `/console/workspaces/${id}/profile/photo`,
  /** Owner only. `GET` the staff of a service; `POST` creates a staff login. */
  consoleStaff: (id: string) => `/console/workspaces/${id}/staff`,
  /** Owner only. `PATCH` name or permissions; `DELETE` removes the person from this service. */
  consoleStaffMember: (id: string, accountId: string) =>
    `/console/workspaces/${id}/staff/${accountId}`,
  /** Owner only. `POST` a new temporary password. */
  consoleStaffPassword: (id: string, accountId: string) =>
    `/console/workspaces/${id}/staff/${accountId}/reset-password`,
  /** Labs on the patient site: `GET` the list (`?city=`); one lab with its tests by slug. */
  labs: {
    list: '/labs',
    /** `GET ?q=&sort=price|nearest&city=`: one row per test, cheapest or same city first. */
    compare: '/labs/compare',
    one: (slug: string) => `/labs/${slug}`,
    /** `POST`: send a booking request. */
    book: (slug: string) => `/labs/${slug}/bookings`,
  },
  /** The patient's lab bookings: `GET` list. */
  myLabBookings: '/me/lab-bookings',
  myLabBooking: (id: string) => `/me/lab-bookings/${id}`,
  /** `GET` the problems reported on one booking; `POST` report one (LB-22). */
  myLabBookingProblems: (id: string) => `/me/lab-bookings/${id}/problems`,
  /** `POST`: cancel until the lab has the sample. */
  myLabBookingCancel: (id: string) => `/me/lab-bookings/${id}/cancel`,
  /** `POST` (LB-35): pay a `payment_pending` booking. `verify` the Razorpay result, `demo` in demo mode, `retry` for a new attempt. */
  myLabBookingPayVerify: (id: string) => `/me/lab-bookings/${id}/pay/verify`,
  myLabBookingPayDemo: (id: string) => `/me/lab-bookings/${id}/pay/demo`,
  myLabBookingPayRetry: (id: string) => `/me/lab-bookings/${id}/pay/retry`,
  /** `POST`: move the day or window. The lab sees it as a new request. */
  myLabBookingReschedule: (id: string) => `/me/lab-bookings/${id}/reschedule`,
  /** `GET`: a short-lived link to the report PDF. */
  myLabBookingReport: (id: string) => `/me/lab-bookings/${id}/report`,
  /** `GET`: who from the lab opened this report. No file content. */
  myLabBookingAccess: (id: string) => `/me/lab-bookings/${id}/access`,
  /** `GET`: the invoice of a paid booking (LB-38), for the page to print. 404 unless invoices are on. */
  myLabBookingInvoice: (id: string) => `/me/lab-bookings/${id}/invoice`,
  /** `GET`: the places a doctor works at (their own, and clinics they are linked to). Schedule and queue routes take `placeId`. */
  consolePlaces: (id: string) => `/console/workspaces/${id}/places`,
  /** Doctors at a Hospital / Clinic. `GET` the links of this service, `POST` an invitation or a request. */
  consoleAffiliations: (id: string) => `/console/workspaces/${id}/affiliations`,
  /** `GET ?q=`: listed doctors (for a clinic) or Hospitals / Clinics (for a doctor) to link with. */
  consoleAffiliationCandidates: (id: string) => `/console/workspaces/${id}/affiliations/candidates`,
  /** `PATCH` the title (clinic) or the front-desk consent (doctor). */
  consoleAffiliation: (id: string, affiliationId: string) =>
    `/console/workspaces/${id}/affiliations/${affiliationId}`,
  /** `POST` accept or decline the other side's invitation or request. */
  consoleAffiliationRespond: (id: string, affiliationId: string) =>
    `/console/workspaces/${id}/affiliations/${affiliationId}/respond`,
  /** `POST` end the link (or withdraw a pending one). */
  consoleAffiliationEnd: (id: string, affiliationId: string) =>
    `/console/workspaces/${id}/affiliations/${affiliationId}/end`,
  /** `POST`: keep a copy of the report in the patient's Records (again, if they deleted it). */
  myLabBookingToRecords: (id: string) => `/me/lab-bookings/${id}/records`,
  /** The lab's side, in the console. All paths are under `console/workspaces/:id/lab`. */
  consoleLab: {
    settings: (id: string) => `/console/workspaces/${id}/lab/settings`,
    photo: (id: string) => `/console/workspaces/${id}/lab/photo`,
    review: (id: string) => `/console/workspaces/${id}/lab/review`,
    hours: (id: string) => `/console/workspaces/${id}/lab/hours`,
    collection: (id: string) => `/console/workspaces/${id}/lab/collection`,
    pause: (id: string) => `/console/workspaces/${id}/lab/pause`,
    emails: (id: string) => `/console/workspaces/${id}/lab/emails`,
    /** `GET`: the lab's own partner fee and its months. Owner only. */
    fee: (id: string) => `/console/workspaces/${id}/lab/fee`,
    /** `GET`: the lab's own settlement statements and balances (LB-37). Owner only, read only. */
    settlements: (id: string) => `/console/workspaces/${id}/lab/settlements`,
    settlement: (id: string, settlementId: string) =>
      `/console/workspaces/${id}/lab/settlements/${settlementId}`,
    /** `GET ?from=&to=`: the lab's revenue by day and test group, and its invoices (LB-38). Owner only. */
    revenue: (id: string) => `/console/workspaces/${id}/lab/revenue`,
    /** `GET`: the invoice of a paid booking (LB-38). Owner or `bookings`; 404 unless invoices are on. */
    invoice: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/invoice`,
    /** `GET`: what Doqto has hidden of this lab, and why (LB-23). */
    visibility: (id: string) => `/console/workspaces/${id}/lab/visibility`,
    catalogue: (id: string) => `/console/workspaces/${id}/lab/catalogue`,
    categories: (id: string) => `/console/workspaces/${id}/lab/categories`,
    tests: (id: string) => `/console/workspaces/${id}/lab/tests`,
    test: (id: string, testId: string) => `/console/workspaces/${id}/lab/tests/${testId}`,
    bookings: (id: string) => `/console/workspaces/${id}/lab/bookings`,
    /** `GET`: problems patients reported on this lab's bookings, with the outcome (LB-22). */
    problems: (id: string) => `/console/workspaces/${id}/lab/problems`,
    decision: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/decision`,
    progress: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/progress`,
    assignee: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/assignee`,
    collectors: (id: string) => `/console/workspaces/${id}/lab/collectors`,
    /** `PUT`: what the patient paid at the lab (LB-31). */
    payment: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/payment`,
    report: (id: string, bookingId: string) =>
      `/console/workspaces/${id}/lab/bookings/${bookingId}/report`,
  },
  /** The pharmacy's side, in the console. All paths are under `console/workspaces/:id/pharmacy`. */
  consolePharmacy: {
    /** `GET` / `PUT`: profile, hours, delivery. */
    shop: (id: string) => `/console/workspaces/${id}/pharmacy/shop`,
    /** `POST`, demo mode only: categories, products and stock, and a shop ready to order from. */
    seedStock: (id: string) => `/console/workspaces/${id}/pharmacy/shop/dev/seed-stock`,
    /** `PUT`: the open / closed toggle. */
    shopOpen: (id: string) => `/console/workspaces/${id}/pharmacy/shop/open`,
    /** `GET` the list; `POST` a new category. */
    categories: (id: string) => `/console/workspaces/${id}/pharmacy/categories`,
    /** `PUT`: the new order of all categories. */
    categoriesOrder: (id: string) => `/console/workspaces/${id}/pharmacy/categories/order`,
    /** `PATCH` rename or hide; `DELETE` (blocked while it has products). */
    category: (id: string, categoryId: string) =>
      `/console/workspaces/${id}/pharmacy/categories/${categoryId}`,
    /** `GET` the list (search, filters, cursor); `POST` a new product. */
    products: (id: string) => `/console/workspaces/${id}/pharmacy/products`,
    /** `GET` / `PATCH` / `DELETE` one product. */
    product: (id: string, productId: string) =>
      `/console/workspaces/${id}/pharmacy/products/${productId}`,
    /** `POST` (multipart `file`): add a picture. */
    productImages: (id: string, productId: string) =>
      `/console/workspaces/${id}/pharmacy/products/${productId}/images`,
    /** `DELETE`: remove the picture at this position. */
    productImage: (id: string, productId: string, index: number) =>
      `/console/workspaces/${id}/pharmacy/products/${productId}/images/${index}`,
    /** `POST`: adjust stock with a reason. */
    productStock: (id: string, productId: string) =>
      `/console/workspaces/${id}/pharmacy/products/${productId}/stock`,
    /** `GET`: the stock history of a product. */
    productStockMovements: (id: string, productId: string) =>
      `/console/workspaces/${id}/pharmacy/products/${productId}/stock-movements`,
    /** `GET`: the CSV template to download. */
    productsImportTemplate: (id: string) =>
      `/console/workspaces/${id}/pharmacy/products/import/template`,
    /** `POST` (multipart `file`): import products from a CSV. */
    productsImport: (id: string) => `/console/workspaces/${id}/pharmacy/products/import`,
    /** `GET`: the shop's orders (`?status=&q=&cursor=&limit=`). */
    orders: (id: string) => `/console/workspaces/${id}/pharmacy/orders`,
    /** `GET`: one order. */
    order: (id: string, orderId: string) => `/console/workspaces/${id}/pharmacy/orders/${orderId}`,
    /** `POST`: accept a placed order. */
    orderAccept: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/accept`,
    /** `POST`: reject a placed order with a reason (a paid order is refunded). */
    orderReject: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/reject`,
    /** `POST`: mark an accepted order packed. */
    orderPack: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/pack`,
    /** `POST`: mark a packed order dispatched = ready for Doqto delivery. */
    orderDispatch: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/dispatch`,
    /** `POST`: cancel an accepted order with a reason (a paid order is refunded). */
    orderCancel: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/cancel`,
    /** `POST`: a packed pickup order is ready for the patient. */
    orderReady: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/ready`,
    /** `POST` `{ code }`: the patient collected it (the pickup code is checked). */
    orderPickedUp: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/picked-up`,
    /** `POST`: mark an item of an accepted order unavailable (the patient decides). */
    orderUnavailable: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/unavailable`,
    /** `GET`: the tax invoice (PDF) of a delivered order. */
    orderInvoice: (id: string, orderId: string) =>
      `/console/workspaces/${id}/pharmacy/orders/${orderId}/invoice`,
    /** `GET ?month=YYYY-MM`: the month's GST sales CSV (owner and manager). */
    gstExport: (id: string) => `/console/workspaces/${id}/pharmacy/gst-export`,
    /** `GET ?from=&to=&granularity=`: sales, commission and what Doqto owes the shop (owner and manager). */
    revenue: (id: string) => `/console/workspaces/${id}/pharmacy/revenue`,
    /** `GET`: low-stock and expiring products (anyone with the products permission). */
    alerts: (id: string) => `/console/workspaces/${id}/pharmacy/alerts`,
    /** `GET`: the shop's settlement statements (owner only). */
    settlements: (id: string) => `/console/workspaces/${id}/pharmacy/settlements`,
    /** `GET`: one statement with its lines. */
    settlement: (id: string, settlementId: string) =>
      `/console/workspaces/${id}/pharmacy/settlements/${settlementId}`,
    /** `GET`: the lines of a statement as CSV. */
    settlementExport: (id: string, settlementId: string) =>
      `/console/workspaces/${id}/pharmacy/settlements/${settlementId}/export`,
  },
  /** Pharmacies on the patient site (public): `GET` the list, one shop by its page address. */
  pharmacies: {
    list: '/pharmacies',
    one: (slug: string) => `/pharmacies/${slug}`,
    /** `GET`: the visible products of a shop (`?category=&q=&inStock=&cursor=&limit=`). */
    products: (slug: string) => `/pharmacies/${slug}/products`,
  },
  /** `GET`: one product with its shop (public). */
  pharmacyProduct: (id: string) => `/pharmacy-products/${id}`,
  /** The patient's pharmacy cart: `GET` (`?fulfilment=`) / `PUT` / `DELETE`. */
  myPharmacyCart: '/me/pharmacy-cart',
  /** `POST`: add a product. */
  myPharmacyCartItems: '/me/pharmacy-cart/items',
  /** `PATCH` the quantity; `DELETE` the line. */
  myPharmacyCartItem: (productId: string) => `/me/pharmacy-cart/items/${productId}`,
  /** The patient's saved addresses: `GET` / `POST`. */
  myAddresses: '/me/addresses',
  /** `PATCH` / `DELETE` one address. */
  myAddress: (id: string) => `/me/addresses/${id}`,
  /** The patient's pharmacy orders. */
  myPharmacyOrders: {
    /** `GET` the list (`?filter=&cursor=&limit=`); `POST` checkout (header `Idempotency-Key`). */
    list: '/me/pharmacy-orders',
    one: (id: string) => `/me/pharmacy-orders/${id}`,
    /** `POST`: the Razorpay Checkout result. */
    payVerify: (id: string) => `/me/pharmacy-orders/${id}/pay/verify`,
    /** `POST` (demo mode only): the "Pay (demo)" button. */
    payDemo: (id: string) => `/me/pharmacy-orders/${id}/pay/demo`,
    /** `POST`: pay again after a failed or abandoned payment (within the payment window). */
    payRetry: (id: string) => `/me/pharmacy-orders/${id}/pay/retry`,
    /** `POST`: cancel before the shop packs it. */
    cancel: (id: string) => `/me/pharmacy-orders/${id}/cancel`,
    /** `POST`: accept the order without the unavailable items (the total is recalculated). */
    partialFillAccept: (id: string) => `/me/pharmacy-orders/${id}/partial-fill/accept`,
    /** `POST`: decline: the whole order is cancelled and refunded. */
    partialFillDecline: (id: string) => `/me/pharmacy-orders/${id}/partial-fill/decline`,
    /** `POST`: report a problem with a delivered order. */
    reportProblem: (id: string) => `/me/pharmacy-orders/${id}/report-problem`,
    /** `GET`: the tax invoice (PDF) of a delivered order. */
    invoice: (id: string) => `/me/pharmacy-orders/${id}/invoice`,
  },
  /** Messages between a patient and the doctor of a booking. */
  chats: {
    /** `GET`: my conversations. */
    list: '/chats',
    /** `GET` (`?after=`) the messages; `POST` a new one. */
    thread: (appointmentId: string) => `/chats/${appointmentId}`,
  },
  /** `GET`: the doctor's conversations. */
  consoleChats: (id: string) => `/console/workspaces/${id}/chats`,
  /** `GET` (`?after=`) the messages; `POST` a reply. */
  consoleChat: (id: string, appointmentId: string) =>
    `/console/workspaces/${id}/chats/${appointmentId}`,
  me: '/me',
  myData: '/me/export',
  /** `GET` the doctors the patient saved. `PUT` / `DELETE` one by doctor id (both can be repeated safely). */
  myFavourites: '/me/favourites',
  myFavourite: (doctorId: string) => `/me/favourites/${doctorId}`,
  myPushSubscriptions: '/me/push-subscriptions',
  myPushSubscription: (id: string) => `/me/push-subscriptions/${id}`,
  transparency: '/transparency',
  /** The patient's own uploaded records (`POST` is multipart). */
  myRecords: '/me/records',
  /** `GET` the Records notice the patient accepted. */
  myLabReportConsent: '/me/records/lab-notice',
  /** `POST`: stop new lab copies and delete the ones already in Records. */
  myLabReportConsentWithdraw: '/me/records/lab-notice/withdraw',
  myRecord: (id: string) => `/me/records/${id}`,
  myRecordFile: (id: string) => `/me/records/${id}/file`,
  myNotifications: '/me/notifications',
  /** `POST`: marks every notification read. */
  myNotificationsRead: '/me/notifications/read',
  myNotificationsUnread: '/me/notifications/unread-count',
  /** Hospitals and clinics (public): `GET` the list, `GET` one by its page address. */
  facilities: '/facilities',
  facility: (slug: string) => `/facilities/${slug}`,
  /** `GET ?q=`: hospitals and clinics, and doctors, from one box. */
  search: '/search',
  doctors: {
    search: '/doctors',
    /** `slug` may also be the doctor's 24-character id; the API checks for an id first. */
    bySlug: (slug: string) => `/doctors/${encodeURIComponent(slug)}`,
    status: (id: string) => `/doctors/${id}/status`,
    slots: (id: string) => `/doctors/${id}/slots`,
    reviews: (id: string) => `/doctors/${id}/reviews`,
  },
  appointments: {
    create: '/appointments',
    mine: '/appointments/mine',
    byId: (id: string) => `/appointments/${id}`,
    cancel: (id: string) => `/appointments/${id}/cancel`,
    reschedule: (id: string) => `/appointments/${id}/reschedule`,
    position: (id: string) => `/appointments/${id}/position`,
  },
  reviews: {
    eligibility: '/reviews/eligibility',
    create: '/reviews',
    byId: (id: string) => `/reviews/${id}`,
    /** The signed-in patient's own review of a visit, to show or edit it. 404 if none. */
    mine: (appointmentId: string) => `/reviews/mine/${appointmentId}`,
    report: (id: string) => `/reviews/${id}/report`,
  },
  payments: {
    verify: '/payments/verify',
    demoPay: '/payments/demo-pay',
  },
  clinic: {
    appointments: '/clinic/appointments',
    confirmAppointment: (id: string) => `/clinic/appointments/${id}/confirm`,
    status: '/clinic/status',
    checkIn: '/clinic/queue/check-in',
    sendOtp: (appointmentId: string) => `/clinic/queue/${appointmentId}/send-otp`,
    next: '/clinic/queue/next',
    noShow: (appointmentId: string) => `/clinic/queue/${appointmentId}/no-show`,
    move: (appointmentId: string) => `/clinic/queue/${appointmentId}/move`,
  },
  doctor: {
    onboarding: '/doctor/onboarding',
    profile: '/doctor/profile',
    registrationDocument: '/doctor/registration-document',
    photo: '/doctor/photo',
    schedule: (clinicId: string) => `/doctor/schedules/${clinicId}`,
  },
  clinics: {
    create: '/clinics',
    mine: '/clinics/mine',
    byId: (id: string) => `/clinics/${id}`,
    photos: (id: string) => `/clinics/${id}/photos`,
    photo: (id: string, index: number) => `/clinics/${id}/photos/${index}`,
    staff: (id: string) => `/clinics/${id}/staff`,
    staffMember: (id: string, userId: string) => `/clinics/${id}/staff/${userId}`,
  },
  geo: { geocode: '/geo/geocode' },
  admin: {
    doctors: '/admin/doctors',
    doctor: (id: string) => `/admin/doctors/${id}`,
    verifyDoctor: (id: string) => `/admin/doctors/${id}/verify`,
    notifications: '/admin/notifications',
  },
} as const;
