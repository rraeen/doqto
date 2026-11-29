import {
  AdminPharmacySettlementsQuerySchema,
  CONTRACT_VERSION,
  ENDPOINTS,
  GenerateAllPharmacySettlementsRequestSchema,
  GeneratePharmacySettlementRequestSchema,
  MarkPharmacySettlementPaidRequestSchema,
  PHARMACY_SETTLEMENT_EXPORT_COLUMNS,
  PharmacySettlementDetailSchema,
  PharmacySettlementResultSchema,
} from './index';

const id = 'a'.repeat(24);
const at = '2026-11-29T10:00:00.000Z';
const base = {
  id,
  number: 'ST/A1B2C3/2026-11-29',
  periodFrom: '2026-11-23',
  periodTo: '2026-11-29',
  status: 'pending',
  grossPaise: 24000,
  commissionPaise: 2400,
  refundsPaise: 0,
  deliveryFeesPaise: 6000,
  netPaise: 21600,
  orderCount: 3,
  generatedAt: at,
  paidAt: null,
  reference: null,
};

describe('pharmacy settlements contract (6.34.0)', () => {
  it('is version 6.34 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(3[4-9]|[4-9]\d)\./));

  it('a statement has lines with an order number, a kind and a signed amount, and nothing about people', () => {
    const d = {
      ...base,
      lines: [
        { orderNumber: 'PH-1', type: 'sale', amountPaise: 12000, at },
        { orderNumber: 'PH-1', type: 'commission', amountPaise: -1200, at },
        { orderNumber: 'PH-1', type: 'refund', amountPaise: -500, at },
      ],
    };
    expect(PharmacySettlementDetailSchema.safeParse(d).success).toBe(true);
    expect(
      PharmacySettlementDetailSchema.safeParse({ ...d, lines: [{ ...d.lines[0], type: 'tip' }] })
        .success,
    ).toBe(false);
    expect(JSON.stringify(Object.keys(PharmacySettlementDetailSchema.shape))).not.toMatch(
      /patient|phone|address/i,
    );
  });

  it('a net below zero is allowed in the shape (it is what a run carries forward)', () => {
    const r = {
      unitId: id,
      shopName: 'Shop',
      status: 'carried_forward',
      settlement: null,
      netPaise: -4500,
    };
    expect(PharmacySettlementResultSchema.safeParse(r).success).toBe(true);
    expect(PharmacySettlementResultSchema.safeParse({ ...r, status: 'lost' }).success).toBe(false);
  });

  it('requests take an IST day and a shop, and nothing more', () => {
    expect(
      GeneratePharmacySettlementRequestSchema.safeParse({ unitId: id, periodTo: '2026-11-29' })
        .success,
    ).toBe(true);
    expect(
      GeneratePharmacySettlementRequestSchema.safeParse({ unitId: id, periodTo: '29-11-2026' })
        .success,
    ).toBe(false);
    expect(
      GeneratePharmacySettlementRequestSchema.safeParse({ unitId: 'x', periodTo: '2026-11-29' })
        .success,
    ).toBe(false);
    expect(
      GenerateAllPharmacySettlementsRequestSchema.safeParse({ periodTo: '2026-11-29', x: 1 })
        .success,
    ).toBe(false);
  });

  it('a payout reference is 3 to 64 plain characters, trimmed', () => {
    expect(
      MarkPharmacySettlementPaidRequestSchema.parse({ reference: ' UTR 1234/56 ' }).reference,
    ).toBe('UTR 1234/56');
    for (const bad of ['', 'ab', '=cmd', '-12345', 'x'.repeat(65), '<script>']) {
      expect(MarkPharmacySettlementPaidRequestSchema.safeParse({ reference: bad }).success).toBe(
        false,
      );
    }
  });

  it('the list query filters and pages, and refuses unknown keys', () => {
    expect(
      AdminPharmacySettlementsQuerySchema.parse({
        status: 'paid',
        unitId: id,
        from: '2026-11-01',
        to: '2026-11-30',
      }),
    ).toMatchObject({ limit: 20 });
    expect(AdminPharmacySettlementsQuerySchema.safeParse({ status: 'late' }).success).toBe(false);
    expect(AdminPharmacySettlementsQuerySchema.safeParse({ sort: 'net' }).success).toBe(false);
  });

  it('has the paths and the CSV columns', () => {
    expect(ENDPOINTS.platform.pharmacySettlementPay('x')).toBe(
      '/platform/pharmacy-settlements/x/pay',
    );
    expect(ENDPOINTS.platform.pharmacySettlementsExport).toBe(
      '/platform/pharmacy-settlements/export',
    );
    expect(ENDPOINTS.consolePharmacy.settlementExport('u', 's')).toBe(
      '/console/workspaces/u/pharmacy/settlements/s/export',
    );
    expect(PHARMACY_SETTLEMENT_EXPORT_COLUMNS).toHaveLength(11);
  });
});
