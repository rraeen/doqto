import {
  AdminLabSettlementsQuerySchema,
  GenerateLabSettlementRequestSchema,
  LAB_SETTLEMENT_EXPORT_COLUMNS,
  LabSettlementDetailSchema,
  LabSettlementListSchema,
  SetLabCommissionRequestSchema,
} from './lab-settlements';
import { ENDPOINTS } from './endpoints';

const id = 'a'.repeat(24);

describe('lab settlements contract (LB-37)', () => {
  const statement = {
    id,
    number: 'LS/AAAAAA/2026-11-30',
    periodFrom: '2026-11-01',
    periodTo: '2026-11-30',
    status: 'pending',
    grossPaise: 100_000,
    commissionPaise: 10_000,
    refundsPaise: 0,
    netPaise: 90_000,
    bookingCount: 1,
    generatedAt: '2026-12-01T00:00:00.000Z',
    paidAt: null,
    reference: null,
  };

  it('a statement line has a booking code, a type and signed amounts, and no patient', () => {
    const line = {
      bookingCode: 'ABC123',
      type: 'payment',
      amountPaise: 100_000,
      commissionPaise: 10_000,
      labPaise: 90_000,
      at: '2026-11-02T00:00:00.000Z',
    };
    expect(LabSettlementDetailSchema.safeParse({ ...statement, lines: [line] }).success).toBe(true);
    expect(
      LabSettlementDetailSchema.safeParse({ ...statement, lines: [{ ...line, type: 'sale' }] })
        .success,
    ).toBe(false);
    expect(JSON.stringify(Object.keys(LabSettlementDetailSchema.shape))).not.toMatch(
      /patient|phone|address|test/i,
    );
  });

  it('the lab list carries what is payable now and the commission in force', () => {
    expect(
      LabSettlementListSchema.safeParse({
        items: [statement],
        nextCursor: null,
        payableNowPaise: -500,
        awaitingPaise: 0,
        commissionPercent: 0,
      }).success,
    ).toBe(true);
  });

  it('commission is 0 to 100 with a reason', () => {
    expect(SetLabCommissionRequestSchema.safeParse({ percent: 12.5, reason: 'Agreed rate' }).success).toBe(true);
    expect(SetLabCommissionRequestSchema.safeParse({ percent: 101, reason: 'Agreed rate' }).success).toBe(false);
    expect(SetLabCommissionRequestSchema.safeParse({ percent: 5 }).success).toBe(false);
  });

  it('generate takes a lab and an IST day; the query is strict', () => {
    expect(GenerateLabSettlementRequestSchema.safeParse({ unitId: id, periodTo: '2026-11-30' }).success).toBe(true);
    expect(GenerateLabSettlementRequestSchema.safeParse({ unitId: id, periodTo: '30-11-2026' }).success).toBe(false);
    expect(AdminLabSettlementsQuerySchema.safeParse({ sort: 'net' }).success).toBe(false);
  });

  it('has a payout file and the routes', () => {
    expect(LAB_SETTLEMENT_EXPORT_COLUMNS).toContain('Net payable');
    expect(ENDPOINTS.platform.labSettlement(id)).toBe(`/platform/lab-settlements/${id}`);
    expect(ENDPOINTS.platform.labCommission(id)).toBe(`/platform/lab-commissions/${id}`);
    expect(ENDPOINTS.consoleLab.settlements(id)).toBe(`/console/workspaces/${id}/lab/settlements`);
  });
});
