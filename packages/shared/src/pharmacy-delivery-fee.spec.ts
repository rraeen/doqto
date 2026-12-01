import {
  PharmacyDeliveryFeeSlabsSchema,
  SetPharmacyDeliveryFeesRequestSchema,
  resolvePharmacyDeliveryFee,
} from './pharmacy-delivery-fee';
import { computePharmacyBill } from './pharmacy-public';

const slabs = [
  { upToKm: 2, feePaise: 2000 },
  { upToKm: 5, feePaise: 4000 },
  { upToKm: 10, feePaise: 8000 },
];

describe('PharmacyDeliveryFeeSlabsSchema', () => {
  it('accepts ascending slabs', () => {
    expect(PharmacyDeliveryFeeSlabsSchema.safeParse(slabs).success).toBe(true);
  });
  it.each([
    ['empty', []],
    ['equal km', [{ upToKm: 2, feePaise: 1 }, { upToKm: 2, feePaise: 2 }]],
    ['descending', [{ upToKm: 5, feePaise: 1 }, { upToKm: 2, feePaise: 2 }]],
    ['fractional paise', [{ upToKm: 2, feePaise: 10.5 }]],
    ['negative fee', [{ upToKm: 2, feePaise: -1 }]],
    ['zero km', [{ upToKm: 0, feePaise: 1 }]],
    ['21 slabs', Array.from({ length: 21 }, (_, i) => ({ upToKm: i + 1, feePaise: 0 }))],
  ])('rejects %s', (_n, v) => {
    expect(PharmacyDeliveryFeeSlabsSchema.safeParse(v).success).toBe(false);
  });
  it('accepts a free slab and rejects extra keys on the request', () => {
    expect(PharmacyDeliveryFeeSlabsSchema.safeParse([{ upToKm: 1, feePaise: 0 }]).success).toBe(true);
    expect(SetPharmacyDeliveryFeesRequestSchema.safeParse({ slabs, x: 1 }).success).toBe(false);
    expect(SetPharmacyDeliveryFeesRequestSchema.safeParse({ slabs }).success).toBe(false);
    expect(SetPharmacyDeliveryFeesRequestSchema.safeParse({ slabs, reason: 'no' }).success).toBe(
      false,
    );
    expect(
      SetPharmacyDeliveryFeesRequestSchema.safeParse({ slabs, reason: 'City rate change' }).success,
    ).toBe(true);
  });
});

describe('resolvePharmacyDeliveryFee', () => {
  it('includes the upper bound of a slab', () => {
    expect(resolvePharmacyDeliveryFee(slabs, 2)).toEqual({
      feePaise: 2000,
      slabIndex: 0,
      distanceKnown: true,
    });
    expect(resolvePharmacyDeliveryFee(slabs, 2.01)?.feePaise).toBe(4000);
    expect(resolvePharmacyDeliveryFee(slabs, 0)?.feePaise).toBe(2000);
    expect(resolvePharmacyDeliveryFee(slabs, 10)?.feePaise).toBe(8000);
  });
  it('is null beyond the last slab', () => {
    expect(resolvePharmacyDeliveryFee(slabs, 10.01)).toBeNull();
  });
  it('uses the first slab for an unknown distance', () => {
    expect(resolvePharmacyDeliveryFee(slabs, null)).toEqual({
      feePaise: 2000,
      slabIndex: 0,
      distanceKnown: false,
    });
  });
});

describe('computePharmacyBill with a fee override', () => {
  const line = { mrpPaise: 10000, pricePaise: 9000, gstPercent: 12, qty: 1, issue: null };
  const shop = { deliveryFeePaise: 1000, freeDeliveryAbovePaise: 20000, minOrderPaise: 0 };
  it('uses the override instead of the shop fee', () => {
    const b = computePharmacyBill([line], shop, 'delivery', 4000);
    expect(b.deliveryFeePaise).toBe(4000);
    expect(b.totalPaise).toBe(13000);
  });
  it('still waives it above the free-delivery amount, and not for pickup', () => {
    expect(
      computePharmacyBill([{ ...line, qty: 3 }], shop, 'delivery', 4000).deliveryFeePaise,
    ).toBe(0);
    expect(computePharmacyBill([line], shop, 'pickup', 4000).deliveryFeePaise).toBe(0);
  });
  it('keeps the old behaviour without an override', () => {
    expect(computePharmacyBill([line], shop).deliveryFeePaise).toBe(1000);
  });
});
