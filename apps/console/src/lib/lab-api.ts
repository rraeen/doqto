import {
  ENDPOINTS,
  LabCatalogueSchema,
  LabCategorySchema,
  LabCollectorsSchema,
  LabConsoleBookingListSchema,
  LabConsoleBookingSchema,
  LabReportLinkSchema,
  LabSettingsSchema,
  LabTestSchema,
  type CreateLabTestRequest,
  type LabCapacity,
  type LabCatalogue,
  type LabCategory,
  type LabCollectors,
  type LabConsoleBooking,
  type LabConsoleBookingList,
  type LabHoursRequest,
  type LabSettings,
  type LabTest,
  type UpdateLabTestRequest,
  type RecordLabPaymentRequest,
} from '@doqto/shared';
import { apiRequest } from './api';

const lab = ENDPOINTS.consoleLab;

export const labSettingsKey = (unitId: string) => ['console', 'lab', 'settings', unitId] as const;
export const labCatalogueKey = (unitId: string) => ['console', 'lab', 'catalogue', unitId] as const;

export const getLabSettings = (unitId: string): Promise<LabSettings> =>
  apiRequest(lab.settings(unitId), { schema: LabSettingsSchema });

export const saveLabPublic = (
  unitId: string,
  body: { phone?: string | null; about?: string | null },
): Promise<LabSettings> =>
  apiRequest(lab.settings(unitId), { method: 'PUT', body, schema: LabSettingsSchema });

export const uploadLabPhoto = (unitId: string, file: File): Promise<LabSettings> => {
  const formData = new FormData();
  formData.append('file', file, file.name);
  return apiRequest(lab.photo(unitId), { method: 'PUT', formData, schema: LabSettingsSchema });
};

export const submitLabReview = (
  unitId: string,
  body: { name: string; address: string; nablAccredited: boolean },
): Promise<LabSettings> =>
  apiRequest(lab.review(unitId), { method: 'POST', body, schema: LabSettingsSchema });

export const saveLabHours = (unitId: string, body: LabHoursRequest): Promise<LabSettings> =>
  apiRequest(lab.hours(unitId), { method: 'PUT', body, schema: LabSettingsSchema });

export const saveLabCollection = (
  unitId: string,
  body: {
    homeCollection: boolean;
    homePins: string[];
    capacity: LabCapacity;
    noticeHours: number;
  },
): Promise<LabSettings> =>
  apiRequest(lab.collection(unitId), { method: 'PUT', body, schema: LabSettingsSchema });

export const saveLabPause = (
  unitId: string,
  body: { paused: boolean; resumeOn: string | null },
): Promise<LabSettings> =>
  apiRequest(lab.pause(unitId), { method: 'PUT', body, schema: LabSettingsSchema });

export const saveLabEmails = (unitId: string, notifyStaff: boolean): Promise<LabSettings> =>
  apiRequest(lab.emails(unitId), {
    method: 'PUT',
    body: { notifyStaff },
    schema: LabSettingsSchema,
  });
export const labBookingsKey = (unitId: string) => ['console', 'lab', 'bookings', unitId] as const;
export const labCollectorsKey = (unitId: string) =>
  ['console', 'lab', 'collectors', unitId] as const;

export const getLabCatalogue = (unitId: string): Promise<LabCatalogue> =>
  apiRequest(lab.catalogue(unitId), { schema: LabCatalogueSchema });

export const createLabCategory = (unitId: string, name: string): Promise<LabCategory> =>
  apiRequest(lab.categories(unitId), { method: 'POST', body: { name }, schema: LabCategorySchema });

export const createLabTest = (unitId: string, body: CreateLabTestRequest): Promise<LabTest> =>
  apiRequest(lab.tests(unitId), { method: 'POST', body, schema: LabTestSchema });

export const updateLabTest = (
  unitId: string,
  testId: string,
  body: UpdateLabTestRequest,
): Promise<LabTest> =>
  apiRequest(lab.test(unitId, testId), { method: 'PATCH', body, schema: LabTestSchema });

export const getLabBookings = (unitId: string): Promise<LabConsoleBookingList> =>
  apiRequest(lab.bookings(unitId), { schema: LabConsoleBookingListSchema });

export const getLabCollectors = (unitId: string): Promise<LabCollectors> =>
  apiRequest(lab.collectors(unitId), { schema: LabCollectorsSchema });

export const decideLabBooking = (
  unitId: string,
  bookingId: string,
  body: { decision: 'accept' | 'reject'; reason?: string },
): Promise<LabConsoleBooking> =>
  apiRequest(lab.decision(unitId, bookingId), {
    method: 'POST',
    body,
    schema: LabConsoleBookingSchema,
  });

export const recordLabPayment = (
  unitId: string,
  bookingId: string,
  body: RecordLabPaymentRequest,
): Promise<LabConsoleBooking> =>
  apiRequest(lab.payment(unitId, bookingId), {
    method: 'PUT',
    body,
    schema: LabConsoleBookingSchema,
  });

export const progressLabBooking = (
  unitId: string,
  bookingId: string,
  step: 'arrived' | 'collected' | 'no_show' | 'processing' | 'completed',
  /** Only with `no_show`: why the sample could not be collected. */
  reason?: string,
): Promise<LabConsoleBooking> =>
  apiRequest(lab.progress(unitId, bookingId), {
    method: 'POST',
    body: reason ? { step, reason } : { step },
    schema: LabConsoleBookingSchema,
  });

export const assignLabCollector = (
  unitId: string,
  bookingId: string,
  accountId: string | null,
): Promise<LabConsoleBooking> =>
  apiRequest(lab.assignee(unitId, bookingId), {
    method: 'PUT',
    body: { accountId },
    schema: LabConsoleBookingSchema,
  });

export const uploadLabReport = (
  unitId: string,
  bookingId: string,
  file: File,
  reason?: string,
): Promise<LabConsoleBooking> => {
  const formData = new FormData();
  formData.append('file', file, file.name);
  if (reason) formData.append('reason', reason);
  return apiRequest(lab.report(unitId, bookingId), {
    method: 'PUT',
    formData,
    schema: LabConsoleBookingSchema,
  });
};

/** Asks for a short-lived link and saves the file. The server logs who opened it. */
export async function openLabReport(unitId: string, bookingId: string): Promise<void> {
  const link = await apiRequest(lab.report(unitId, bookingId), { schema: LabReportLinkSchema });
  const url = new URL(link.url);
  const href = url.pathname.startsWith('/api/v1/demo-storage/')
    ? `${url.pathname}${url.search}`
    : link.url;
  const a = document.createElement('a');
  a.href = href;
  a.download = link.fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
