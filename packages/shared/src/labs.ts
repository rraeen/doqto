/**
 * Labs: a lab that Doqto approved is listed for patients, who pick tests and send a booking
 * request (no online payment: the lab accepts or rejects, the patient pays at the lab). The lab
 * then collects the sample (at the lab or at the patient's home), and uploads the report.
 */
import { z } from 'zod';
import { PaymentOrderSchema } from './appointments';
import { IsoDateTimeSchema, ObjectIdSchema } from './common';

/** The path of the day a sample can be collected in. */
export const LAB_COLLECTION_MODES = ['lab', 'home'] as const;
export const LabCollectionModeSchema = z.enum(LAB_COLLECTION_MODES);
export type LabCollectionMode = z.infer<typeof LabCollectionModeSchema>;

/** Rough parts of a day: the lab confirms the exact time when it accepts. */
export const LAB_WINDOWS = ['morning', 'afternoon', 'evening'] as const;
export const LabWindowSchema = z.enum(LAB_WINDOWS);
export type LabWindow = z.infer<typeof LabWindowSchema>;

/**
 * requested -> accepted -> sample_collected -> processing -> report_ready -> completed.
 * A lab can reject a request; the patient can cancel until the sample is collected; a request
 * nobody answers within a day expires; a patient who is not there for a collection is a no_show.
 */
export const LAB_BOOKING_STATUSES = [
  /** Pay online chosen (LB-35): waiting for the payment. The lab does not see it yet. */
  'payment_pending',
  'requested',
  'accepted',
  'sample_collected',
  'processing',
  'report_ready',
  'completed',
  'rejected',
  'cancelled_by_patient',
  'expired',
  'no_show',
] as const;
export const LabBookingStatusSchema = z.enum(LAB_BOOKING_STATUSES);
export type LabBookingStatus = z.infer<typeof LabBookingStatusSchema>;

/** Hours a request can wait for the lab before it expires. */
export const LAB_REQUEST_EXPIRY_HOURS = 24;
/**
 * An unpaid `payment_pending` booking expires after this long (LB-35): the same rule as pharmacy
 * orders (`PHARMACY_PAYMENT_WINDOW_MINUTES`).
 */
export const LAB_PAYMENT_WINDOW_MINUTES = 15;

/** How the patient pays (LB-35): online through Doqto before the lab sees the request, or at the lab. */
export const LAB_PAYMENT_METHODS = ['at_lab', 'online'] as const;
export const LabPaymentMethodSchema = z.enum(LAB_PAYMENT_METHODS);
export type LabPaymentMethod = z.infer<typeof LabPaymentMethodSchema>;
/** `refund_pending` / `refunded` (LB-36): the payment is on its way back, or back, to the patient. */
export const LAB_ONLINE_PAYMENT_STATUSES = [
  'pending',
  'failed',
  'paid',
  'refund_pending',
  'refunded',
] as const;
export type LabOnlinePaymentStatus = (typeof LAB_ONLINE_PAYMENT_STATUSES)[number];
/**
 * Why a paid lab booking was refunded in full (LB-36): the lab said no, nobody answered in time, the
 * patient cancelled before the sample was collected, or the payment arrived after the booking ended.
 */
export const LAB_REFUND_REASONS = ['rejected', 'expired', 'cancelled_by_patient', 'late_payment'] as const;
export type LabRefundReason = (typeof LAB_REFUND_REASONS)[number];
export const LAB_TESTS_PER_BOOKING_MAX = 20;
/** The most a single test can cost, in paise (₹50,000). */
export const LAB_TEST_PRICE_MAX_PAISE = 5_000_000;

export const LAB_OPEN_STATUSES: readonly LabBookingStatus[] = [
  'requested',
  'accepted',
  'sample_collected',
  'processing',
  'report_ready',
];
/** A patient can still cancel until the lab has the sample. */
export const LAB_PATIENT_CANCELLABLE: readonly LabBookingStatus[] = ['requested', 'accepted'];

// ---- Catalogue (the lab's tests and the groups they are in) --------------------------------

export const LabCategorySchema = z.object({ id: ObjectIdSchema, name: z.string() });
export type LabCategory = z.infer<typeof LabCategorySchema>;

export const LabTestSchema = z.object({
  id: ObjectIdSchema,
  name: z.string(),
  categoryId: ObjectIdSchema.nullable(),
  categoryName: z.string().nullable(),
  pricePaise: z.number().int().nonnegative(),
  sampleType: z.string().nullable(),
  preparation: z.string().nullable(),
  turnaroundHours: z.number().int().positive().nullable(),
  homeCollection: z.boolean(),
  active: z.boolean(),
});
export type LabTest = z.infer<typeof LabTestSchema>;

export const LabCatalogueSchema = z.object({
  categories: z.array(LabCategorySchema),
  tests: z.array(LabTestSchema),
});
export type LabCatalogue = z.infer<typeof LabCatalogueSchema>;

/** `POST /console/workspaces/:id/lab/categories` */
export const CreateLabCategoryRequestSchema = z
  .object({ name: z.string().trim().min(2).max(60) })
  .strict();
export type CreateLabCategoryRequest = z.infer<typeof CreateLabCategoryRequestSchema>;

const testFields = {
  name: z.string().trim().min(2).max(120),
  categoryId: ObjectIdSchema.nullable(),
  pricePaise: z.number().int().min(0).max(LAB_TEST_PRICE_MAX_PAISE),
  sampleType: z.string().trim().max(60).nullable(),
  preparation: z.string().trim().max(400).nullable(),
  turnaroundHours: z.number().int().min(1).max(720).nullable(),
  homeCollection: z.boolean(),
  active: z.boolean(),
};

/** `POST /console/workspaces/:id/lab/tests` */
export const CreateLabTestRequestSchema = z
  .object({
    name: testFields.name,
    pricePaise: testFields.pricePaise,
    categoryId: testFields.categoryId.optional(),
    sampleType: testFields.sampleType.optional(),
    preparation: testFields.preparation.optional(),
    turnaroundHours: testFields.turnaroundHours.optional(),
    homeCollection: testFields.homeCollection.optional(),
    active: testFields.active.optional(),
  })
  .strict();
export type CreateLabTestRequest = z.infer<typeof CreateLabTestRequestSchema>;

/** `PATCH /console/workspaces/:id/lab/tests/:testId`: any of the fields. */
export const UpdateLabTestRequestSchema = z
  .object({
    name: testFields.name.optional(),
    pricePaise: testFields.pricePaise.optional(),
    categoryId: testFields.categoryId.optional(),
    sampleType: testFields.sampleType.optional(),
    preparation: testFields.preparation.optional(),
    turnaroundHours: testFields.turnaroundHours.optional(),
    homeCollection: testFields.homeCollection.optional(),
    active: testFields.active.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateLabTestRequest = z.infer<typeof UpdateLabTestRequestSchema>;

// ---- What patients see of a lab ------------------------------------------------------------

export const LabListItemSchema = z.object({
  id: ObjectIdSchema,
  slug: z.string(),
  name: z.string(),
  city: z.string(),
  nablAccredited: z.boolean(),
  homeCollection: z.boolean(),
  turnaroundHours: z.number().int().nullable(),
  testCount: z.number().int().nonnegative(),
  /** With a search: the names of this lab's tests that matched it (a few). */
  matchedTests: z.array(z.string()),
});
export type LabListItem = z.infer<typeof LabListItemSchema>;

export const LabListSchema = z.object({ items: z.array(LabListItemSchema) });
export type LabList = z.infer<typeof LabListSchema>;

const Hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One weekly opening session. `day` is 0 Sunday … 6 Saturday. */
export const LabHoursSessionSchema = z
  .object({ day: z.number().int().min(0).max(6), start: Hhmm, end: Hhmm })
  .strict()
  .refine((s) => s.start < s.end, { path: ['end'], message: 'Closing time is after opening time' });

export const LabCapacitySchema = z
  .object({
    morning: z.number().int().min(1).max(500).nullable(),
    afternoon: z.number().int().min(1).max(500).nullable(),
    evening: z.number().int().min(1).max(500).nullable(),
  })
  .strict();
export type LabCapacity = z.infer<typeof LabCapacitySchema>;

/** A lab with the tests it offers (only the ones switched on). */
export const LabProfileSchema = LabListItemSchema.extend({
  address: z.string(),
  phone: z.string().nullable(),
  about: z.string().nullable(),
  photoUrl: z.string().nullable(),
  hours: z.array(LabHoursSessionSchema),
  closedDates: z.array(IsoDay),
  homePins: z.array(z.string()),
  capacity: LabCapacitySchema,
  noticeHours: z.number().int().min(0).max(72),
  /** False while the lab has paused new requests. */
  acceptingRequests: z.boolean(),
  /** Whether the patient can pay online when booking (LB-35); pay at the lab is always offered. */
  onlinePayment: z.boolean().optional(),
  catalogue: LabCatalogueSchema,
});
export type LabProfile = z.infer<typeof LabProfileSchema>;

const PendingReviewSchema = z
  .object({
    name: z.string(),
    address: z.string(),
    nablAccredited: z.boolean(),
    status: z.enum(['pending', 'rejected']),
    reviewNote: z.string().nullable(),
  })
  .strict();

/** What the lab owner edits. Patients keep seeing the approved name, address and NABL claim. */
export const LabSettingsSchema = z
  .object({
    name: z.string(),
    address: z.string(),
    nablAccredited: z.boolean(),
    phone: z.string().nullable(),
    about: z.string().nullable(),
    photoUrl: z.string().nullable(),
    pending: PendingReviewSchema.nullable(),
    hours: z.array(LabHoursSessionSchema),
    closedDates: z.array(IsoDay),
    homeCollection: z.boolean(),
    homePins: z.array(z.string()),
    capacity: LabCapacitySchema,
    noticeHours: z.number().int(),
    paused: z.boolean(),
    resumeOn: IsoDay.nullable(),
    notifyStaff: z.boolean(),
    outsideHours: z.array(
      z.object({ code: z.string(), date: IsoDay, window: LabWindowSchema }).strict(),
    ),
  })
  .strict();
export type LabSettings = z.infer<typeof LabSettingsSchema>;

export const UpdateLabPublicRequestSchema = z
  .object({
    phone: z.string().trim().regex(/^\+?\d[\d ]{7,14}\d$/).nullable().optional(),
    about: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
export type UpdateLabPublicRequest = z.infer<typeof UpdateLabPublicRequestSchema>;

export const LabReviewRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().min(5).max(400),
    nablAccredited: z.boolean(),
  })
  .strict();
export type LabReviewRequest = z.infer<typeof LabReviewRequestSchema>;

export const LabHoursRequestSchema = z
  .object({
    hours: z.array(LabHoursSessionSchema).max(21),
    closedDates: z.array(IsoDay).max(60),
  })
  .strict();
export type LabHoursRequest = z.infer<typeof LabHoursRequestSchema>;

export const LabCollectionRequestSchema = z
  .object({
    homeCollection: z.boolean(),
    homePins: z.array(z.string().regex(/^[1-9]\d{5}$/)).max(40),
    capacity: LabCapacitySchema,
    noticeHours: z.number().int().min(0).max(72),
  })
  .strict();
export type LabCollectionRequest = z.infer<typeof LabCollectionRequestSchema>;

export const LabPauseRequestSchema = z
  .object({ paused: z.boolean(), resumeOn: IsoDay.nullable() })
  .strict();
export type LabPauseRequest = z.infer<typeof LabPauseRequestSchema>;

export const LabEmailAudienceRequestSchema = z.object({ notifyStaff: z.boolean() }).strict();
export type LabEmailAudienceRequest = z.infer<typeof LabEmailAudienceRequestSchema>;

// ---- Bookings ------------------------------------------------------------------------------

export const LabCollectionSchema = z.object({
  mode: LabCollectionModeSchema,
  /** The day (IST) the patient wants the sample collected or to visit the lab. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  window: LabWindowSchema,
  /** For home collection: where to come. */
  address: z.string().nullable(),
});
export type LabCollection = z.infer<typeof LabCollectionSchema>;

/** `POST /labs/:slug/bookings`: a request, not a payment. */
export const CreateLabBookingRequestSchema = z
  .object({
    testIds: z.array(ObjectIdSchema).min(1).max(LAB_TESTS_PER_BOOKING_MAX),
    patientName: z.string().trim().min(2).max(120),
    mode: LabCollectionModeSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    window: LabWindowSchema,
    address: z.string().trim().min(5).max(400).optional(),
    note: z.string().trim().max(400).optional(),
    /** The patient accepted the Records notice shown on the form. */
    recordsConsent: z.literal(true),
    /** Missing means `at_lab`. `online` waits for the payment before the lab sees it (LB-35). */
    paymentMethod: LabPaymentMethodSchema.optional(),
  })
  .strict()
  .refine((v) => v.mode !== 'home' || Boolean(v.address), {
    path: ['address'],
    message: 'Enter the address for home collection',
  });
export type CreateLabBookingRequest = z.infer<typeof CreateLabBookingRequestSchema>;

/** `POST /me/lab-bookings/:id/reschedule`: move the day or window. The request starts again. */
export const RescheduleLabBookingRequestSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    window: LabWindowSchema,
    address: z.string().trim().min(5).max(400).optional(),
  })
  .strict();
export type RescheduleLabBookingRequest = z.infer<typeof RescheduleLabBookingRequestSchema>;

/** One test at one lab, for a price comparison. Distance is null until a lab has a map point. */
export const LabCompareItemSchema = z
  .object({
    labId: ObjectIdSchema,
    slug: z.string(),
    labName: z.string(),
    city: z.string(),
    testId: ObjectIdSchema,
    testName: z.string(),
    pricePaise: z.number().int().nonnegative(),
    homeCollection: z.boolean(),
    distanceKm: z.number().nullable(),
  })
  .strict();
export type LabCompareItem = z.infer<typeof LabCompareItemSchema>;

export const LabCompareListSchema = z.object({ items: z.array(LabCompareItemSchema) }).strict();
export type LabCompareList = z.infer<typeof LabCompareListSchema>;

/** A lab action as admin sees it. No test name, phone or file. */
export const LabAuditItemSchema = z
  .object({
    at: IsoDateTimeSchema,
    action: z.string(),
    actorId: ObjectIdSchema,
    code: z.string().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  })
  .strict();
export const LabAuditListSchema = z.object({ items: z.array(LabAuditItemSchema) }).strict();
export type LabAuditList = z.infer<typeof LabAuditListSchema>;

const BookingItemSchema = z.object({
  testId: ObjectIdSchema,
  name: z.string(),
  pricePaise: z.number().int().nonnegative(),
});

const HistorySchema = z.object({
  status: LabBookingStatusSchema,
  at: IsoDateTimeSchema,
  /** The day and window this step replaced, when the patient moved the booking. */
  date: z.string().optional(),
  window: LabWindowSchema.optional(),
  /** Why a report was replaced. Never a test result. */
  note: z.string().optional(),
});

/** A booking as the patient sees it. */
export const LAB_PAYMENT_MODES = ['cash', 'upi', 'card'] as const;
export type LabPaymentMode = (typeof LAB_PAYMENT_MODES)[number];

/** What the patient paid at the lab (LB-31). Doqto does not take this money. */
export const LabPaymentSchema = z.object({
  amountPaise: z.number().int().nonnegative(),
  mode: z.enum(LAB_PAYMENT_MODES),
  /** Why the amount differs from the booking total. */
  reason: z.string().nullable(),
  paidAt: IsoDateTimeSchema,
});
export type LabPayment = z.infer<typeof LabPaymentSchema>;

/**
 * A refund of an online lab payment (LB-36). Always the whole payment, never more. `pending` until
 * the gateway confirms the money is back (a gateway that could not be reached is retried).
 */
export const LabRefundSchema = z.object({
  status: z.enum(['pending', 'processed']),
  amountPaise: z.number().int().nonnegative(),
  reason: z.enum(LAB_REFUND_REASONS),
  requestedAt: IsoDateTimeSchema,
  processedAt: IsoDateTimeSchema.nullable(),
});
export type LabRefund = z.infer<typeof LabRefundSchema>;

/**
 * Paid online through Doqto (LB-35). `checkout` is what the patient's app needs to pay while the
 * booking is `payment_pending` (the gateway order); it is `null` otherwise and always for the lab.
 */
export const LabOnlinePaymentSchema = z.object({
  status: z.enum(LAB_ONLINE_PAYMENT_STATUSES),
  amountPaise: z.number().int().nonnegative(),
  paidAt: IsoDateTimeSchema.nullable(),
  /** When an unpaid booking expires. */
  payBy: IsoDateTimeSchema.nullable(),
  checkout: PaymentOrderSchema.nullable(),
  /** The refund of this payment (LB-36), once one is owed. */
  refund: LabRefundSchema.nullable().optional(),
});
export type LabOnlinePayment = z.infer<typeof LabOnlinePaymentSchema>;

/** `POST /me/lab-bookings/:id/pay/verify`: the Razorpay Checkout result. */
export const VerifyLabPaymentRequestSchema = z
  .object({
    razorpayOrderId: z.string().min(1),
    razorpayPaymentId: z.string().min(1),
    razorpaySignature: z.string().min(1),
  })
  .strict();
export type VerifyLabPaymentRequest = z.infer<typeof VerifyLabPaymentRequestSchema>;

/** `reason` is required when the amount differs from the booking total. */
export const RecordLabPaymentRequestSchema = z.object({
  amountPaise: z.number().int().nonnegative().max(100_000_000),
  mode: z.enum(LAB_PAYMENT_MODES),
  reason: z.string().trim().max(200).optional(),
});
export type RecordLabPaymentRequest = z.infer<typeof RecordLabPaymentRequestSchema>;

export const LabBookingSchema = z.object({
  id: ObjectIdSchema,
  /** A short code the patient can read out at the lab. */
  code: z.string(),
  status: LabBookingStatusSchema,
  lab: z.object({ id: ObjectIdSchema, slug: z.string(), name: z.string(), city: z.string() }),
  patientName: z.string(),
  items: z.array(BookingItemSchema),
  totalPaise: z.number().int().nonnegative(),
  collection: LabCollectionSchema,
  note: z.string().nullable(),
  /** Why the lab said no, or why the sample could not be collected. */
  rejectReason: z.string().nullable(),
  history: z.array(HistorySchema),
  /** The report can be downloaded when this is true. */
  reportReady: z.boolean(),
  /** Set once the lab records what was paid at the counter or at collection. */
  payment: LabPaymentSchema.nullable().optional(),
  /** Missing on bookings made before LB-35: those are `at_lab`. */
  paymentMethod: LabPaymentMethodSchema.optional(),
  /** The online payment (LB-35), when the patient chose to pay online. */
  onlinePayment: LabOnlinePaymentSchema.nullable().optional(),
  createdAt: IsoDateTimeSchema,
});
export type LabBooking = z.infer<typeof LabBookingSchema>;

export const LabBookingListSchema = z.object({ items: z.array(LabBookingSchema) });
export type LabBookingList = z.infer<typeof LabBookingListSchema>;

/** A booking as the lab sees it: with the patient's contact and who is collecting. */
export const LabConsoleBookingSchema = LabBookingSchema.omit({ lab: true }).extend({
  patientPhone: z.string(),
  assignedTo: z.object({ accountId: ObjectIdSchema, name: z.string() }).nullable(),
  /** When the collector said they reached the patient (6.16.0). */
  arrivedAt: IsoDateTimeSchema.nullable().optional(),
  reportUploadedAt: IsoDateTimeSchema.nullable(),
});
export type LabConsoleBooking = z.infer<typeof LabConsoleBookingSchema>;

export const LabConsoleBookingListSchema = z.object({
  items: z.array(LabConsoleBookingSchema),
  /** Whether report upload is switched on (it waits for the data-protection review in live). */
  reportsEnabled: z.boolean(),
});
export type LabConsoleBookingList = z.infer<typeof LabConsoleBookingListSchema>;

/** `POST /console/workspaces/:id/lab/bookings/:bookingId/decision` */
export const LabBookingDecisionRequestSchema = z
  .object({
    decision: z.enum(['accept', 'reject']),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict()
  .refine((v) => v.decision !== 'reject' || Boolean(v.reason), {
    path: ['reason'],
    message: 'Tell the patient why',
  });
export type LabBookingDecisionRequest = z.infer<typeof LabBookingDecisionRequestSchema>;

/** The steps a lab moves a booking through after accepting it. */
export const LAB_PROGRESS_STEPS = ['arrived', 'collected', 'no_show', 'processing', 'completed'] as const;
/**
 * `arrived` only notes the time the collector reached the patient (the booking stays `accepted`).
 * `no_show` is "could not collect" and needs the reason; the patient sees it.
 */
export const LabProgressRequestSchema = z
  .object({
    step: z.enum(LAB_PROGRESS_STEPS),
    reason: z.string().trim().min(3, 'Say why the sample could not be collected').max(200).optional(),
  })
  .strict()
  .refine((v) => v.step !== 'no_show' || Boolean(v.reason), {
    path: ['reason'],
    message: 'Say why the sample could not be collected',
  })
  .refine((v) => v.step === 'no_show' || v.reason === undefined, {
    path: ['reason'],
    message: 'A reason goes only with "could not collect"',
  });
export type LabProgressRequest = z.infer<typeof LabProgressRequestSchema>;

/** `PUT .../bookings/:bookingId/assignee` */
export const LabAssignRequestSchema = z
  .object({ accountId: ObjectIdSchema.nullable() })
  .strict();
export type LabAssignRequest = z.infer<typeof LabAssignRequestSchema>;

/** The people who can be given a collection: the owner and staff with the collection permission. */
export const LabCollectorsSchema = z.object({
  items: z.array(z.object({ accountId: ObjectIdSchema, name: z.string() })),
});
export type LabCollectors = z.infer<typeof LabCollectorsSchema>;

/**
 * The Records notice stored on a booking. This is the wording already shown on the form.
 * The lawyer has not signed it (ADR 0008, before going live).
 */
export const LAB_REPORT_NOTICE_VERSION = '2026-11-15';

/** What the patient agreed, and whether they later withdrew it. */
export const LabReportConsentSchema = z
  .object({
    noticeVersion: z.string(),
    acceptedAt: z.string().datetime().nullable(),
    withdrawnAt: z.string().datetime().nullable(),
  })
  .strict();
export type LabReportConsent = z.infer<typeof LabReportConsentSchema>;

/** One open or download. No file name and no file content. */
export const LabReportAccessItemSchema = z
  .object({
    actorName: z.string(),
    role: z.enum(['patient', 'lab']),
    action: z.enum(['open', 'download']),
    bookingId: z.string(),
    at: z.string().datetime(),
  })
  .strict();
export type LabReportAccessItem = z.infer<typeof LabReportAccessItemSchema>;

export const LabReportAccessListSchema = z
  .object({ items: z.array(LabReportAccessItemSchema) })
  .strict();
export type LabReportAccessList = z.infer<typeof LabReportAccessListSchema>;

export const LabReportAccessQuerySchema = z
  .object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();
export type LabReportAccessQuery = z.infer<typeof LabReportAccessQuerySchema>;

/** `GET /me/lab-bookings/:id/report`: a short-lived link to the PDF. */
export const LabReportLinkSchema = z.object({
  url: z.string(),
  expiresAt: IsoDateTimeSchema,
  /** A name for the saved file, such as `lab-report-K7Q2MX.pdf`. */
  fileName: z.string(),
});
export type LabReportLink = z.infer<typeof LabReportLinkSchema>;

/** Report files: PDF or an image of one, up to 5 MB (the same rule as patient records). */
export const LAB_REPORT_MAX_BYTES = 5 * 1024 * 1024;
