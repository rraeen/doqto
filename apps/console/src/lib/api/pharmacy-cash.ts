import { ApiError } from '@doqto/api-client';
import {
  ENDPOINTS,
  ClosePharmacyCashDayRequestSchema,
  PharmacyCashDaySchema,
  RecordPharmacyCashDepositRequestSchema,
  type PharmacyCashDay,
  type PharmacyCashRow,
  type RecordPharmacyCashDepositRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';

/** Cash on delivery reconciliation (PH-101, admin). Real and mock both implement it. */
export interface PharmacyCashClient {
  day(date: string): Promise<PharmacyCashDay>;
  deposit(body: RecordPharmacyCashDepositRequest): Promise<PharmacyCashDay>;
  close(date: string, note?: string): Promise<PharmacyCashDay>;
}

export const pharmacyCashKey = ['console', 'admin', 'pharmacy-cash'] as const;

export const realPharmacyCashClient: PharmacyCashClient = {
  day: (date) =>
    apiRequest(`${ENDPOINTS.platform.pharmacyCash}?date=${encodeURIComponent(date)}`, {
      schema: PharmacyCashDaySchema,
    }),
  deposit: (body) =>
    apiRequest(ENDPOINTS.platform.pharmacyCashDeposits, {
      method: 'POST',
      body: RecordPharmacyCashDepositRequestSchema.parse(body),
      schema: PharmacyCashDaySchema,
    }),
  close: (date, note) =>
    apiRequest(ENDPOINTS.platform.pharmacyCashClose, {
      method: 'POST',
      body: ClosePharmacyCashDayRequestSchema.parse({ date, ...(note ? { note } : {}) }),
      schema: PharmacyCashDaySchema,
    }),
};

const sid = (n: number) => (n + 0x7c00).toString(16).padStart(24, '0');

/** The IST day (`YYYY-MM-DD`) of now. */
export const istToday = (now: Date = new Date()) =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** In memory: two delivery staff with cash collected today and not yet deposited. */
export function createMockPharmacyCashClient(
  options: { delayMs?: number; today?: string } = {},
): PharmacyCashClient {
  const delay = options.delayMs ?? 200;
  const today = options.today ?? istToday();
  const rows = new Map<string, PharmacyCashRow[]>();
  const row = (
    n: number,
    name: string,
    orders: number,
    collected: number,
    numbers: string[],
  ): PharmacyCashRow => ({
    staffId: sid(n),
    staffName: name,
    orders,
    collectedPaise: collected,
    depositedPaise: 0,
    outstandingPaise: collected,
    outstandingOrders: numbers,
    depositReference: null,
    depositedAt: null,
  });
  rows.set(today, [
    row(1, 'Ravi Kumar', 3, 54000, ['PH-20261129-5101', 'PH-20261129-5102', 'PH-20261129-5103']),
    row(2, 'Sunita Devi', 2, 31800, ['PH-20261129-5104', 'PH-20261129-5105']),
  ]);
  const wait = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const build = (date: string): PharmacyCashDay => {
    const list = rows.get(date) ?? [];
    const sum = (f: (r: PharmacyCashRow) => number) => list.reduce((n, r) => n + f(r), 0);
    return {
      date,
      rows: structuredClone(list),
      totals: {
        orders: sum((r) => r.orders),
        collectedPaise: sum((r) => r.collectedPaise),
        depositedPaise: sum((r) => r.depositedPaise),
        outstandingPaise: sum((r) => r.outstandingPaise),
      },
      closed: false,
      closeNote: null,
    };
  };
  return {
    async day(date) {
      await wait();
      return build(date);
    },
    async deposit(body) {
      await wait();
      const parsed = RecordPharmacyCashDepositRequestSchema.parse(body);
      const found = (rows.get(parsed.date) ?? []).find(
        (r) => r.staffId === parsed.staffId && r.outstandingPaise > 0,
      );
      if (!found) throw new ApiError(404, 'NOT_FOUND', 'No cash is waiting', {});
      if (parsed.amountPaise !== found.outstandingPaise) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'The amount must equal the cash outstanding', {
          issues: [{ path: 'amountPaise', message: 'Must equal the outstanding cash' }],
        });
      }
      found.depositedPaise += parsed.amountPaise;
      found.outstandingPaise = 0;
      found.outstandingOrders = [];
      found.depositReference = parsed.reference;
      found.depositedAt = new Date().toISOString();
      return build(parsed.date);
    },
    async close(date, note) {
      await wait();
      const day = build(date);
      if (day.totals.outstandingPaise > 0 && (!note || note.trim().length < 5)) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'A difference needs a note', {
          issues: [{ path: 'note', message: 'Write at least 5 characters' }],
        });
      }
      day.closed = true;
      day.closeNote = note ?? null;
      return day;
    },
  };
}

let mock: PharmacyCashClient | undefined;

/** Mock until `NEXT_PUBLIC_PHARMACY_CASH_API=real` (or the orders switch) points at the API. */
export function getPharmacyCashClient(): PharmacyCashClient {
  if (
    process.env.NEXT_PUBLIC_PHARMACY_CASH_API === 'real' ||
    process.env.NEXT_PUBLIC_PHARMACY_ORDERS_API === 'real'
  ) {
    return realPharmacyCashClient;
  }
  mock ??= createMockPharmacyCashClient();
  return mock;
}
