import {
  ENDPOINTS,
  LabInvoiceSchema,
  LabRevenueSchema,
  type LabInvoice,
  type LabRevenue,
} from '@doqto/shared';
import { apiRequest } from './api';

export const labRevenueKey = (unitId: string, from: string, to: string) =>
  ['console', 'lab', 'revenue', unitId, from, to] as const;
export const labInvoiceKey = (unitId: string, bookingId: string) =>
  ['console', 'lab', 'invoice', unitId, bookingId] as const;

/** The lab's revenue by day and test group, and its invoices (LB-38). Owner only, read only. */
export const getLabRevenue = (unitId: string, from: string, to: string): Promise<LabRevenue> =>
  apiRequest(ENDPOINTS.consoleLab.revenue(unitId), {
    query: { from, to },
    schema: LabRevenueSchema,
  });

/** The invoice of a paid booking. 404 while invoices are off; 409 until it qualifies. */
export const getLabInvoice = (unitId: string, bookingId: string): Promise<LabInvoice> =>
  apiRequest(ENDPOINTS.consoleLab.invoice(unitId, bookingId), { schema: LabInvoiceSchema });
