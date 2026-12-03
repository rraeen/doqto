import {
  ENDPOINTS,
  PlatformDoctorListSchema,
  PlatformDoctorSchema,
  type PlatformDoctor,
  type PlatformDoctorList,
} from '@doqto/shared';
import type { DirectoryFilter, ModerationTarget } from '@/components/admin/provider-directory';
import { apiRequest } from '../api';

export const adminDoctorsKey = ['admin', 'doctors'] as const;

const paths = ENDPOINTS.platform;

export const listDoctors = ({ q, status, cursor }: DirectoryFilter): Promise<PlatformDoctorList> => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  return apiRequest(query ? `${paths.doctorListings}?${query}` : paths.doctorListings, {
    schema: PlatformDoctorListSchema,
  });
};

export const getDoctor = (id: string): Promise<PlatformDoctor> =>
  apiRequest(paths.doctorListing(id), { schema: PlatformDoctorSchema });

export const moderateDoctor = ({ id, suspend, reason }: ModerationTarget): Promise<PlatformDoctor> =>
  apiRequest((suspend ? paths.doctorSuspend : paths.doctorRestore)(id), {
    method: 'POST',
    body: { reason },
    schema: PlatformDoctorSchema,
  });
