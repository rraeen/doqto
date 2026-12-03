import { ENDPOINTS, LabNumbersSchema, type LabNumbers } from '@doqto/shared';
import { apiRequest } from '../api';

export const adminLabNumbersKey = ['admin', 'reports', 'labs'] as const;

export function getLabNumbers(): Promise<LabNumbers> {
  return apiRequest(ENDPOINTS.platform.reportsLabs, { schema: LabNumbersSchema });
}
