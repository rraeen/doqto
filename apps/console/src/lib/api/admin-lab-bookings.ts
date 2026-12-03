import {
  ENDPOINTS,
  LabAdminBookingPageSchema,
  LabAdminBookingSchema,
  type LabAdminBooking,
  type LabAdminBookingPage,
  type LabAdminRevealField,
  type LabBookingStatus,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface LabBookingsQuery {
  unitId?: string;
  status?: LabBookingStatus;
  /** The booked day, `YYYY-MM-DD`. */
  day?: string;
  cursor?: string | null;
}

/** What the support screens need from the server (LB-21). Tests pass their own. */
export interface LabBookingsAdminClient {
  list(query: LabBookingsQuery): Promise<LabAdminBookingPage>;
  /** Each field in `reveal` is logged by the server when this role may see it. */
  get(id: string, reveal: readonly LabAdminRevealField[]): Promise<LabAdminBooking>;
}

export const adminLabBookingsKey = ['admin', 'lab-bookings'] as const;

const paths = ENDPOINTS.platform;

export const labBookingsAdminClient: LabBookingsAdminClient = {
  list: ({ unitId, status, day, cursor }) =>
    apiRequest(paths.labBookings, {
      query: {
        ...(unitId ? { unitId } : {}),
        ...(status ? { status } : {}),
        ...(day ? { day } : {}),
        ...(cursor ? { cursor } : {}),
      },
      schema: LabAdminBookingPageSchema,
    }),
  get: (id, reveal) => {
    const query = reveal.map((field) => `reveal=${field}`).join('&');
    return apiRequest(`${paths.labBooking(id)}${query ? `?${query}` : ''}`, {
      schema: LabAdminBookingSchema,
    });
  },
};
