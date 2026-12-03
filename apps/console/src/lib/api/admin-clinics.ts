import {
  ENDPOINTS,
  PlatformClinicListSchema,
  PlatformClinicSchema,
  type PlatformClinic,
  type PlatformClinicList,
} from '@doqto/shared';
import type { DirectoryFilter, ModerationTarget } from '@/components/admin/provider-directory';
import { apiRequest } from '../api';

export const adminClinicsKey = ['admin', 'clinics'] as const;

const paths = ENDPOINTS.platform;

export const listClinics = ({ q, status, cursor }: DirectoryFilter): Promise<PlatformClinicList> => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  return apiRequest(query ? `${paths.clinicListings}?${query}` : paths.clinicListings, {
    schema: PlatformClinicListSchema,
  });
};

export const getClinic = (id: string): Promise<PlatformClinic> =>
  apiRequest(paths.clinicListing(id), { schema: PlatformClinicSchema });

export const moderateClinic = ({ id, suspend, reason }: ModerationTarget): Promise<PlatformClinic> =>
  apiRequest((suspend ? paths.clinicSuspend : paths.clinicRestore)(id), {
    method: 'POST',
    body: { reason },
    schema: PlatformClinicSchema,
  });
