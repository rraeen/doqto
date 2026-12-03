import {
  AdminBookingCancelResultSchema,
  AdminBookingPageSchema,
  AdminBookingSchema,
  ENDPOINTS,
  type AdminBooking,
  type AdminBookingCancelRequest,
  type AdminBookingCancelResult,
  type AdminBookingPage,
  type AppointmentStatus,
  type LabAdminRevealField,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface BookingsQuery {
  doctorId?: string;
  status?: AppointmentStatus;
  /** The visit day, `YYYY-MM-DD`. */
  day?: string;
  cursor?: string | null;
}

/** What the bookings screens need from the server (AD-03). Tests pass their own. */
export interface BookingsAdminClient {
  list(query: BookingsQuery): Promise<AdminBookingPage>;
  /** Each field in `reveal` is logged by the server when this role may see it. */
  get(id: string, reveal: readonly LabAdminRevealField[]): Promise<AdminBooking>;
  cancel(id: string, body: AdminBookingCancelRequest): Promise<AdminBookingCancelResult>;
}

export const adminBookingsKey = ['admin', 'bookings'] as const;

const paths = ENDPOINTS.platform;

export const bookingsAdminClient: BookingsAdminClient = {
  list: ({ doctorId, status, day, cursor }) =>
    apiRequest(paths.bookings, {
      query: {
        ...(doctorId ? { doctorId } : {}),
        ...(status ? { status } : {}),
        ...(day ? { day } : {}),
        ...(cursor ? { cursor } : {}),
      },
      schema: AdminBookingPageSchema,
    }),
  get: (id, reveal) => {
    const query = reveal.map((field) => `reveal=${field}`).join('&');
    return apiRequest(`${paths.booking(id)}${query ? `?${query}` : ''}`, {
      schema: AdminBookingSchema,
    });
  },
  cancel: (id, body) =>
    apiRequest(paths.bookingCancel(id), {
      method: 'POST',
      body,
      schema: AdminBookingCancelResultSchema,
    }),
};
