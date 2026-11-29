import {
  CONTRACT_VERSION,
  ENDPOINTS,
  PHARMACY_REVENUE_MAX_DAYS,
  PharmacyRevenueQuerySchema,
  PharmacyRevenueSchema,
  pharmacyRevenueDays,
} from './index';

describe('pharmacy revenue contract (6.32.0)', () => {
  it('is version 6.32 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(3[2-9]|[4-9]\d)\./));

  it('counts whole days, both ends included', () => {
    expect(pharmacyRevenueDays('2026-11-01', '2026-11-01')).toBe(1);
    expect(pharmacyRevenueDays('2026-11-01', '2026-11-30')).toBe(30);
    expect(pharmacyRevenueDays('2026-01-01', '2026-12-31')).toBe(365);
  });

  it('the query has defaults and every field optional', () => {
    expect(PharmacyRevenueQuerySchema.parse({})).toEqual({ granularity: 'day' });
    expect(
      PharmacyRevenueQuerySchema.parse({
        from: '2026-11-01',
        to: '2026-11-30',
        granularity: 'week',
      }),
    ).toMatchObject({ granularity: 'week' });
  });

  it('refuses bad dates, a reversed range, more than 400 days, unknown keys and granularities', () => {
    for (const bad of [
      { from: '2026-13-01' },
      { to: '28-11-2026' },
      { from: '2026-11-30', to: '2026-11-01' },
      { from: '2025-01-01', to: '2026-11-30' },
      { granularity: 'year' },
      { sort: 'sales' },
    ]) {
      expect(PharmacyRevenueQuerySchema.safeParse(bad).success).toBe(false);
    }
    expect(
      PharmacyRevenueQuerySchema.safeParse({ from: '2025-10-25', to: '2026-11-28' }).success,
    ).toBe(true);
    expect(PHARMACY_REVENUE_MAX_DAYS).toBe(400);
  });

  it('describes the answer, with no room for patient data', () => {
    const empty = {
      from: '2026-11-01',
      to: '2026-11-01',
      granularity: 'day',
      periods: [
        {
          start: '2026-11-01',
          orders: 0,
          deliveredSalesPaise: 0,
          commissionPaise: 0,
          refundsPaise: 0,
          netPaise: 0,
          deliveryFeesPaise: 0,
        },
      ],
      totals: {
        orders: 0,
        deliveredSalesPaise: 0,
        commissionPaise: 0,
        refundsPaise: 0,
        netPaise: 0,
        deliveryFeesPaise: 0,
        averageOrderPaise: 0,
      },
      awaitingDelivery: { salesPaise: 0, deliveryFeesPaise: 0 },
      payableNowPaise: 0,
      payableNowWithDeliveryFeesPaise: 0,
      topProducts: [],
      categories: [],
      ended: { rejected: 0, cancelled: 0, expired: 0, total: 0, ratePercent: 0 },
    };
    expect(PharmacyRevenueSchema.safeParse(empty).success).toBe(true);
    expect(
      PharmacyRevenueSchema.safeParse({ ...empty, totals: { ...empty.totals, orders: 1.5 } })
        .success,
    ).toBe(false);
    expect(Object.keys(PharmacyRevenueSchema.shape).join()).not.toMatch(
      /patient|phone|address|name/i,
    );
  });

  it('has the path', () => {
    expect(ENDPOINTS.consolePharmacy.revenue('u')).toBe('/console/workspaces/u/pharmacy/revenue');
  });
});
