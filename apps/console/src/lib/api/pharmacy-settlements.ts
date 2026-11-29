import {
  AdminPharmacySettlementDetailSchema,
  AdminPharmacySettlementListSchema,
  ENDPOINTS,
  GenerateAllPharmacySettlementsResultSchema,
  PharmacySettlementDetailSchema,
  PharmacySettlementListSchema,
  PharmacySettlementResultSchema,
  type AdminPharmacySettlement,
  type AdminPharmacySettlementDetail,
  type AdminPharmacySettlementList,
  type GenerateAllPharmacySettlementsResult,
  type PharmacySettlementDetail,
  type PharmacySettlementLine,
  type PharmacySettlementList,
  type PharmacySettlementResult,
  type PharmacySettlementStatus,
} from '@doqto/shared';
import { buildUrl, apiRequest } from '../api';

const platform = ENDPOINTS.platform;
const shop = ENDPOINTS.consolePharmacy;

export interface AdminSettlementsQuery {
  status?: PharmacySettlementStatus;
  cursor?: string | null;
}

/** What the shop's statements screen needs (PH-62). Real and mock both implement it. */
export interface PharmacySettlementsClient {
  list(unitId: string): Promise<PharmacySettlementList>;
  get(unitId: string, id: string): Promise<PharmacySettlementDetail>;
  exportCsv(unitId: string, id: string): Promise<string>;
}

/** What Doqto staff need (PH-62). */
export interface AdminPharmacySettlementsClient {
  list(query: AdminSettlementsQuery): Promise<AdminPharmacySettlementList>;
  get(id: string): Promise<AdminPharmacySettlementDetail>;
  generate(unitId: string, periodTo: string): Promise<PharmacySettlementResult>;
  generateAll(periodTo: string): Promise<GenerateAllPharmacySettlementsResult>;
  pay(id: string, reference: string): Promise<AdminPharmacySettlementDetail>;
  exportCsv(status: PharmacySettlementStatus): Promise<string>;
}

export const pharmacySettlementsKey = ['console', 'pharmacy', 'settlements'] as const;
export const adminPharmacySettlementsKey = ['admin', 'pharmacy', 'settlements'] as const;

async function fetchCsv(path: string): Promise<string> {
  const res = await fetch(buildUrl(path), { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export const realPharmacySettlementsClient: PharmacySettlementsClient = {
  list: (unitId) => apiRequest(shop.settlements(unitId), { schema: PharmacySettlementListSchema }),
  get: (unitId, id) =>
    apiRequest(shop.settlement(unitId, id), { schema: PharmacySettlementDetailSchema }),
  exportCsv: (unitId, id) => fetchCsv(shop.settlementExport(unitId, id)),
};

export const realAdminPharmacySettlementsClient: AdminPharmacySettlementsClient = {
  list: (q) =>
    apiRequest(platform.pharmacySettlements, {
      query: { status: q.status, cursor: q.cursor ?? undefined },
      schema: AdminPharmacySettlementListSchema,
    }),
  get: (id) =>
    apiRequest(platform.pharmacySettlement(id), { schema: AdminPharmacySettlementDetailSchema }),
  generate: (unitId, periodTo) =>
    apiRequest(platform.pharmacySettlementsGenerate, {
      method: 'POST',
      body: { unitId, periodTo },
      schema: PharmacySettlementResultSchema,
    }),
  generateAll: (periodTo) =>
    apiRequest(platform.pharmacySettlementsGenerateAll, {
      method: 'POST',
      body: { periodTo },
      schema: GenerateAllPharmacySettlementsResultSchema,
    }),
  pay: (id, reference) =>
    apiRequest(platform.pharmacySettlementPay(id), {
      method: 'POST',
      body: { reference },
      schema: AdminPharmacySettlementDetailSchema,
    }),
  exportCsv: (status) => fetchCsv(`${platform.pharmacySettlementsExport}?status=${status}`),
};

// ---- Mock ------------------------------------------------------------------------------------

const oid = (n: number) => (n + 0xa000).toString(16).padStart(24, '0');
const money = (p: number) => (p / 100).toFixed(2);

function line(order: string, type: PharmacySettlementLine['type'], amount: number, at: string) {
  return { orderNumber: order, type, amountPaise: amount, at } satisfies PharmacySettlementLine;
}

/** Two statements of one shop, one of them with a refund taken off, as the API would answer. */
function seedStatements(): AdminPharmacySettlementDetail[] {
  const shopRow = { unitId: oid(1), shopName: 'City Care Pharmacy' };
  const make = (
    n: number,
    periodFrom: string,
    periodTo: string,
    status: PharmacySettlementStatus,
    lines: PharmacySettlementLine[],
    reference: string | null,
  ): AdminPharmacySettlementDetail => {
    const gross = lines.filter((l) => l.type === 'sale').reduce((t, l) => t + l.amountPaise, 0);
    const commission = -lines
      .filter((l) => l.type === 'commission')
      .reduce((t, l) => t + l.amountPaise, 0);
    const refunds = -lines
      .filter((l) => l.type === 'refund')
      .reduce((t, l) => t + l.amountPaise, 0);
    const fees = lines
      .filter((l) => l.type === 'delivery_fee')
      .reduce((t, l) => t + l.amountPaise, 0);
    return {
      id: oid(100 + n),
      ...shopRow,
      number: `ST/${shopRow.unitId.slice(-6).toUpperCase()}/${periodTo}`,
      periodFrom,
      periodTo,
      status,
      grossPaise: gross,
      commissionPaise: commission,
      refundsPaise: refunds,
      deliveryFeesPaise: fees,
      netPaise: gross - commission - refunds,
      orderCount: lines.filter((l) => l.type === 'sale').length,
      generatedAt: `${periodTo}T04:00:00.000Z`,
      paidAt: status === 'paid' ? `${periodTo}T10:00:00.000Z` : null,
      reference,
      lines,
    };
  };
  return [
    make(
      2,
      '2026-11-23',
      '2026-11-29',
      'pending',
      [
        line('PH-20261124-1001', 'sale', 48000, '2026-11-24T08:00:00.000Z'),
        line('PH-20261124-1001', 'delivery_fee', 4000, '2026-11-24T08:00:00.000Z'),
        line('PH-20261124-1001', 'commission', -4800, '2026-11-24T08:00:00.000Z'),
        line('PH-20261126-1044', 'sale', 21500, '2026-11-26T09:00:00.000Z'),
        line('PH-20261126-1044', 'commission', -2150, '2026-11-26T09:00:00.000Z'),
        line('PH-20261120-0990', 'refund', -3000, '2026-11-27T09:00:00.000Z'),
      ],
      null,
    ),
    make(
      1,
      '2026-11-16',
      '2026-11-22',
      'paid',
      [
        line('PH-20261118-0950', 'sale', 90000, '2026-11-18T08:00:00.000Z'),
        line('PH-20261118-0950', 'commission', -9000, '2026-11-18T08:00:00.000Z'),
      ],
      'UTR 4821 7730',
    ),
  ];
}

export interface MockSettlementsOptions {
  delayMs?: number;
  empty?: boolean;
}

const wait = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export function createMockPharmacySettlementsClient(
  options: MockSettlementsOptions = {},
): PharmacySettlementsClient {
  const delay = options.delayMs ?? 250;
  const rows = options.empty ? [] : seedStatements();
  const strip = ({ lines: _l, unitId: _u, shopName: _s, ...s }: AdminPharmacySettlementDetail) => s;
  return {
    async list() {
      await wait(delay);
      return PharmacySettlementListSchema.parse({
        items: rows.map(strip),
        nextCursor: null,
        payableNowPaise: options.empty ? 0 : -1200,
      });
    },
    async get(_unitId, id) {
      await wait(delay);
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error('Statement not found');
      return PharmacySettlementDetailSchema.parse({ ...strip(row), lines: row.lines });
    },
    async exportCsv(_unitId, id) {
      const row = rows.find((r) => r.id === id);
      return [
        'Order,Type,Amount,Date',
        ...(row?.lines ?? []).map(
          (l) => `${l.orderNumber},${l.type},${money(l.amountPaise)},${l.at}`,
        ),
      ].join('\r\n');
    },
  };
}

export function createMockAdminPharmacySettlementsClient(
  options: MockSettlementsOptions = {},
): AdminPharmacySettlementsClient {
  const delay = options.delayMs ?? 250;
  const rows = options.empty ? [] : seedStatements();
  const summary = ({ lines: _l, ...s }: AdminPharmacySettlementDetail): AdminPharmacySettlement =>
    s;
  const find = (id: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error('Statement not found');
    return row;
  };
  return {
    async list(q) {
      await wait(delay);
      const items = rows.filter((r) => !q.status || r.status === q.status).map(summary);
      return AdminPharmacySettlementListSchema.parse({
        items,
        nextCursor: null,
        total: items.length,
      });
    },
    async get(id) {
      await wait(delay);
      return AdminPharmacySettlementDetailSchema.parse(find(id));
    },
    async generate(unitId, _periodTo) {
      await wait(delay);
      return PharmacySettlementResultSchema.parse({
        unitId,
        shopName: 'City Care Pharmacy',
        status: 'nothing',
        settlement: null,
        netPaise: 0,
      });
    },
    async generateAll(periodTo) {
      await wait(delay);
      return GenerateAllPharmacySettlementsResultSchema.parse({
        periodTo,
        created: 0,
        exists: rows.length,
        nothing: 0,
        carriedForward: 0,
        items: [],
      });
    },
    async pay(id, reference) {
      await wait(delay);
      const row = find(id);
      if (row.status === 'paid') {
        if (row.reference === reference) return row;
        throw new Error('This statement was already paid with another reference');
      }
      if (rows.some((r) => r.reference === reference)) {
        throw new Error('This payout reference is used by another statement');
      }
      row.status = 'paid';
      row.reference = reference;
      row.paidAt = new Date().toISOString();
      return AdminPharmacySettlementDetailSchema.parse(row);
    },
    async exportCsv(status) {
      const head =
        'Statement,Shop,Period from,Period to,Orders,Gross,Commission,Refunds,Net payable,Status,Reference';
      return [
        head,
        ...rows
          .filter((r) => r.status === status)
          .map((r) =>
            [
              r.number,
              r.shopName,
              r.periodFrom,
              r.periodTo,
              r.orderCount,
              money(r.grossPaise),
              money(r.commissionPaise),
              money(r.refundsPaise),
              money(r.netPaise),
              r.status,
              r.reference ?? '',
            ].join(','),
          ),
      ].join('\r\n');
    },
  };
}

let mock: PharmacySettlementsClient | undefined;
let adminMock: AdminPharmacySettlementsClient | undefined;
const real = () => process.env.NEXT_PUBLIC_PHARMACY_SETTLEMENTS_API === 'real';

/** Mock until PH-62 is in use: set `NEXT_PUBLIC_PHARMACY_SETTLEMENTS_API=real`. */
export function getPharmacySettlementsClient(): PharmacySettlementsClient {
  if (real()) return realPharmacySettlementsClient;
  mock ??= createMockPharmacySettlementsClient();
  return mock;
}

export function getAdminPharmacySettlementsClient(): AdminPharmacySettlementsClient {
  if (real()) return realAdminPharmacySettlementsClient;
  adminMock ??= createMockAdminPharmacySettlementsClient();
  return adminMock;
}
