import { ENDPOINTS, PharmacyAlertsSchema, type PharmacyAlerts } from '@doqto/shared';
import { apiRequest } from '../api';

/** What the dashboard's stock-alerts card needs from the server. Real and mock both implement it. */
export interface PharmacyAlertsClient {
  get(unitId: string): Promise<PharmacyAlerts>;
}

export const pharmacyAlertsKey = (unitId: string) =>
  ['console', 'pharmacy', 'alerts', unitId] as const;

/** Talks to the real API (PH-65). */
export const realPharmacyAlertsClient: PharmacyAlertsClient = {
  get: (unitId) =>
    apiRequest(ENDPOINTS.consolePharmacy.alerts(unitId), { schema: PharmacyAlertsSchema }),
};

export interface MockAlertsOptions {
  delayMs?: number;
  /** Nothing low and nothing expiring. */
  empty?: boolean;
}

const oid = (n: number) => (n + 0xa000).toString(16).padStart(24, '0');

/** An in-memory answer shaped like `GET .../pharmacy/alerts` (PH-65). */
export function createMockPharmacyAlertsClient(
  options: MockAlertsOptions = {},
): PharmacyAlertsClient {
  const delay = options.delayMs ?? 250;
  return {
    async get() {
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
      if (options.empty) {
        return PharmacyAlertsSchema.parse({
          today,
          lowStockCount: 0,
          expiringCount: 0,
          lowStock: [],
          expiring: [],
        });
      }
      return PharmacyAlertsSchema.parse({
        today,
        lowStockCount: 3,
        expiringCount: 2,
        lowStock: [
          { productId: oid(1), name: 'Cough syrup', stock: 0, lowStockAt: 5 },
          { productId: oid(2), name: 'ORS powder', stock: 3, lowStockAt: 10 },
          { productId: oid(3), name: 'Paracetamol 500 mg', stock: 5, lowStockAt: 5 },
        ],
        expiring: [
          {
            productId: oid(4),
            name: 'Nasal drops',
            stock: 8,
            nearestExpiry: '2026-01-01',
            expired: true,
          },
          {
            productId: oid(5),
            name: 'Vitamin C 500 mg',
            stock: 20,
            nearestExpiry: '2099-01-01',
            expired: false,
          },
        ],
      });
    },
  };
}

let mock: PharmacyAlertsClient | undefined;

/** The alerts client. Mock until PH-65 is in use: set `NEXT_PUBLIC_PHARMACY_ALERTS_API=real`. */
export function getPharmacyAlertsClient(): PharmacyAlertsClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_ALERTS_API === 'real') return realPharmacyAlertsClient;
  mock ??= createMockPharmacyAlertsClient();
  return mock;
}
