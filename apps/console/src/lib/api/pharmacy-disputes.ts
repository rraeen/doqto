import { ApiError } from '@doqto/api-client';
import {
  ENDPOINTS,
  PharmacyDisputePageSchema,
  PharmacyDisputeSchema,
  ResolvePharmacyDisputeRequestSchema,
  type PharmacyDispute,
  type PharmacyDisputePage,
  type PharmacyDisputeStatus,
  type ResolvePharmacyDisputeRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';
import { getPharmacyDeliveryClient } from './pharmacy-delivery';

export interface DisputeListQuery {
  status?: PharmacyDisputeStatus;
  cursor?: string | null;
}

/** What the dispute screens need from the server (PH-64). Real and mock both implement it. */
export interface PharmacyDisputesClient {
  list(query: DisputeListQuery): Promise<PharmacyDisputePage>;
  get(id: string): Promise<PharmacyDispute>;
  /** What can still be refunded on the order, in paise (the cap of a refund). */
  refundable(orderId: string): Promise<number>;
  resolve(id: string, body: ResolvePharmacyDisputeRequest): Promise<PharmacyDispute>;
}

export const pharmacyDisputesKey = ['admin', 'pharmacy-disputes'] as const;

const paths = ENDPOINTS.platform;

export const realPharmacyDisputesClient: PharmacyDisputesClient = {
  list: (query) =>
    apiRequest(paths.pharmacyDisputes, {
      query: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
        limit: '20',
      },
      schema: PharmacyDisputePageSchema,
    }),
  get: (id) => apiRequest(paths.pharmacyDispute(id), { schema: PharmacyDisputeSchema }),
  refundable: async (orderId) => {
    const o = await getPharmacyDeliveryClient().get(orderId);
    return Math.max(0, o.bill.totalPaise - o.payment.refundedPaise);
  },
  resolve: (id, body) =>
    apiRequest(paths.pharmacyDisputeResolve(id), {
      method: 'POST',
      body: ResolvePharmacyDisputeRequestSchema.parse(body),
      schema: PharmacyDisputeSchema,
    }),
};

const oid = (n: number): string => n.toString(16).padStart(24, '0');

/** An in-memory queue. It checks the same rules as the server, including the refund cap. */
export function createMockPharmacyDisputesClient(): PharmacyDisputesClient {
  const rows: PharmacyDispute[] = [
    ['wrong_item', 'Sharma Medical Store'],
    ['damaged_item', 'City Chemist'],
    ['missing_item', 'Sharma Medical Store'],
  ].map(([kind, shopName], i) => ({
    id: oid(500 + i),
    orderId: oid(700 + i),
    orderNumber: `PH-20261127-${1000 + i}`,
    shopName: shopName!,
    kind: kind as PharmacyDispute['kind'],
    status: 'open' as const,
    openedAt: new Date(Date.UTC(2026, 10, 27, 8 + i)).toISOString(),
    resolutionNote: null,
    refundedPaise: 0,
    resolvedAt: null,
  }));
  const refundable = new Map(rows.map((r) => [r.orderId, 25_000]));
  const find = (id: string): PharmacyDispute => {
    const r = rows.find((x) => x.id === id);
    if (!r) throw new ApiError(404, 'NOT_FOUND', 'Dispute not found', {});
    return r;
  };
  return {
    async list({ status }) {
      const items = rows.filter((r) => !status || r.status === status);
      return { items: items.map((r) => ({ ...r })), nextCursor: null, total: items.length };
    },
    async get(id) {
      return { ...find(id) };
    },
    async refundable(orderId) {
      return refundable.get(orderId) ?? 0;
    },
    async resolve(id, body) {
      const parsed = ResolvePharmacyDisputeRequestSchema.safeParse(body);
      if (!parsed.success) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        });
      }
      const r = find(id);
      if (r.status !== 'open') throw new ApiError(409, 'CONFLICT', 'Already closed', {});
      const { outcome, note, refundPaise } = parsed.data;
      if (outcome === 'refunded') {
        const left = refundable.get(r.orderId) ?? 0;
        if (refundPaise! > left) {
          throw new ApiError(409, 'CONFLICT', 'More than is left to refund', {});
        }
        refundable.set(r.orderId, left - refundPaise!);
        r.refundedPaise = refundPaise!;
      }
      r.status = outcome;
      r.resolutionNote = note;
      r.resolvedAt = new Date().toISOString();
      return { ...r };
    },
  };
}

let mock: PharmacyDisputesClient | undefined;

/** Mock until `NEXT_PUBLIC_PHARMACY_DISPUTES_API=real` (or `NEXT_PUBLIC_PHARMACY_ORDERS_API=real`). */
export function getPharmacyDisputesClient(): PharmacyDisputesClient {
  const real =
    process.env.NEXT_PUBLIC_PHARMACY_DISPUTES_API === 'real' ||
    process.env.NEXT_PUBLIC_PHARMACY_ORDERS_API === 'real';
  if (real) return realPharmacyDisputesClient;
  mock ??= createMockPharmacyDisputesClient();
  return mock;
}
