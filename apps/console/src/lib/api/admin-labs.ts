import {
  AdminLabListingListSchema,
  AdminLabListingSchema,
  ENDPOINTS,
  type AdminLabListing,
  type AdminLabListingList,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface LabListingTarget {
  unitId: string;
  /** Absent: the whole lab. */
  testId?: string;
  /** True hides it from the public pages, false shows it again. */
  hide: boolean;
  reason: string;
}

export const adminLabListingsKey = ['admin', 'lab-listings'] as const;

const paths = ENDPOINTS.platform;

export const listLabListings = (): Promise<AdminLabListingList> =>
  apiRequest(paths.labListings, { schema: AdminLabListingListSchema });

export const getLabListing = (unitId: string): Promise<AdminLabListing> =>
  apiRequest(paths.labListing(unitId), { schema: AdminLabListingSchema });

export const changeLabListing = ({
  unitId,
  testId,
  hide,
  reason,
}: LabListingTarget): Promise<AdminLabListing> => {
  const path = testId
    ? (hide ? paths.labTestHide : paths.labTestUnhide)(unitId, testId)
    : (hide ? paths.labListingHide : paths.labListingUnhide)(unitId);
  return apiRequest(path, { method: 'POST', body: { reason }, schema: AdminLabListingSchema });
};
