import {
  AdminLabFeeDetailSchema,
  AdminLabFeeListSchema,
  ENDPOINTS,
  LabFeeStatementSchema,
  type AdminLabFeeDetail,
  type AdminLabFeeList,
  type LabFeeStatement,
  type SetLabFeeRequest,
} from '@doqto/shared';
import { apiRequest } from './api';

const paths = ENDPOINTS.platform;

export const adminLabFeesKey = ['admin', 'lab-fees'] as const;
export const ownLabFeeKey = (unitId: string) => ['console', 'lab', 'fee', unitId] as const;

export const listLabFees = (): Promise<AdminLabFeeList> =>
  apiRequest(paths.labFees, { schema: AdminLabFeeListSchema });

export const getLabFee = (unitId: string): Promise<AdminLabFeeDetail> =>
  apiRequest(paths.labFee(unitId), { schema: AdminLabFeeDetailSchema });

export const setLabFee = (unitId: string, body: SetLabFeeRequest): Promise<AdminLabFeeDetail> =>
  apiRequest(paths.labFee(unitId), { method: 'PUT', body, schema: AdminLabFeeDetailSchema });

export const payLabFee = (
  unitId: string,
  month: string,
  reference: string,
): Promise<AdminLabFeeDetail> =>
  apiRequest(paths.labFeePay(unitId, month), {
    method: 'POST',
    body: { reference },
    schema: AdminLabFeeDetailSchema,
  });

/** The signed-in lab owner's own fee. */
export const getOwnLabFee = (unitId: string): Promise<LabFeeStatement> =>
  apiRequest(ENDPOINTS.consoleLab.fee(unitId), { schema: LabFeeStatementSchema });
