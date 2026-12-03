import {
  AdminLabPayoutListSchema,
  AdminLabSettlementDetailSchema,
  AdminLabSettlementListSchema,
  ENDPOINTS,
  GenerateAllLabSettlementsResultSchema,
  LabCommissionSchema,
  LabSettlementDetailSchema,
  LabSettlementListSchema,
  type AdminLabPayoutList,
  type AdminLabSettlementDetail,
  type AdminLabSettlementList,
  type GenerateAllLabSettlementsResult,
  type LabCommission,
  type LabSettlementDetail,
  type LabSettlementList,
  type LabSettlementStatus,
  type SetLabCommissionRequest,
} from '@doqto/shared';
import { apiRequest, buildUrl } from './api';

const platform = ENDPOINTS.platform;

export const adminLabSettlementsKey = ['admin', 'lab-settlements'] as const;
export const ownLabSettlementsKey = (unitId: string) =>
  ['console', 'lab', 'settlements', unitId] as const;

/** Doqto finance (LB-37). */
export const listLabPayouts = (): Promise<AdminLabPayoutList> =>
  apiRequest(platform.labSettlementsLabs, { schema: AdminLabPayoutListSchema });

export const listLabSettlements = (status?: LabSettlementStatus): Promise<AdminLabSettlementList> =>
  apiRequest(platform.labSettlements, { query: { status }, schema: AdminLabSettlementListSchema });

export const generateAllLabSettlements = (periodTo: string): Promise<GenerateAllLabSettlementsResult> =>
  apiRequest(platform.labSettlementsGenerateAll, {
    method: 'POST',
    body: { periodTo },
    schema: GenerateAllLabSettlementsResultSchema,
  });

export const payLabSettlement = (id: string, reference: string): Promise<AdminLabSettlementDetail> =>
  apiRequest(platform.labSettlementPay(id), {
    method: 'POST',
    body: { reference },
    schema: AdminLabSettlementDetailSchema,
  });

export const getLabCommission = (unitId: string): Promise<LabCommission> =>
  apiRequest(platform.labCommission(unitId), { schema: LabCommissionSchema });

export const setLabCommission = (
  unitId: string,
  body: SetLabCommissionRequest,
): Promise<LabCommission> =>
  apiRequest(platform.labCommission(unitId), { method: 'PUT', body, schema: LabCommissionSchema });

/** The payout file as text (pending statements by default). */
export async function labPayoutCsv(status: LabSettlementStatus = 'pending'): Promise<string> {
  const res = await fetch(buildUrl(`${platform.labSettlementsExport}?status=${status}`), {
    credentials: 'include',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** The signed-in lab owner's own statements. */
export const getOwnLabSettlements = (unitId: string): Promise<LabSettlementList> =>
  apiRequest(ENDPOINTS.consoleLab.settlements(unitId), { schema: LabSettlementListSchema });

export const getOwnLabSettlement = (unitId: string, id: string): Promise<LabSettlementDetail> =>
  apiRequest(ENDPOINTS.consoleLab.settlement(unitId, id), { schema: LabSettlementDetailSchema });
