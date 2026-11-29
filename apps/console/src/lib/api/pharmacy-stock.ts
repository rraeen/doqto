import {
  ENDPOINTS,
  PharmacyImportResultSchema,
  PharmacyStockAdjustmentResultSchema,
  PharmacyStockMovementPageSchema,
  type AdjustPharmacyStockRequest,
  type PharmacyImportResult,
  type PharmacyStockAdjustmentResult,
  type PharmacyStockMovementPage,
} from '@doqto/shared';
import { apiRequest } from '@/lib/api';

/** What the stock dialog and the import wizard need from the server. Real and mock both implement it. */
export interface PharmacyStockClient {
  adjust(
    unitId: string,
    productId: string,
    body: AdjustPharmacyStockRequest,
  ): Promise<PharmacyStockAdjustmentResult>;
  /** Newest first. */
  movements(
    unitId: string,
    productId: string,
    cursor?: string | null,
  ): Promise<PharmacyStockMovementPage>;
  importCsv(unitId: string, file: File): Promise<PharmacyImportResult>;
}

export const pharmacyMovementsKey = (unitId: string, productId: string) =>
  ['console', 'pharmacy', 'stock-movements', unitId, productId] as const;

const routes = ENDPOINTS.consolePharmacy;

/** Talks to the real API (PH-16 and PH-17). */
export const realPharmacyStockClient: PharmacyStockClient = {
  adjust: (unitId, productId, body) =>
    apiRequest(routes.productStock(unitId, productId), {
      method: 'POST',
      body,
      schema: PharmacyStockAdjustmentResultSchema,
    }),
  movements: (unitId, productId, cursor) =>
    apiRequest(routes.productStockMovements(unitId, productId), {
      query: { cursor: cursor ?? undefined, limit: 10 },
      schema: PharmacyStockMovementPageSchema,
    }),
  importCsv: (unitId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest(routes.productsImport(unitId), {
      method: 'POST',
      formData,
      schema: PharmacyImportResultSchema,
    });
  },
};
