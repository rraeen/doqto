import {
  ENDPOINTS,
  PlatformTotalsSchema,
  PlatformZoneTotalsSchema,
  type PlatformTotals,
  type PlatformZoneTotals,
} from '@doqto/shared';
import { apiRequest } from '../api';

export const platformTotalsKey = ['admin', 'reports', 'totals'] as const;
export const platformZonesKey = ['admin', 'reports', 'zones'] as const;

export function listPlatformTotals(): Promise<PlatformTotals> {
  return apiRequest(ENDPOINTS.platform.reportsTotals, { schema: PlatformTotalsSchema });
}

export function listPlatformZoneTotals(): Promise<PlatformZoneTotals> {
  return apiRequest(ENDPOINTS.platform.reportsZones, { schema: PlatformZoneTotalsSchema });
}
