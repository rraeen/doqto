import {
  CodRefundPharmacyOrderRequestSchema,
  DeliverPharmacyOrderRequestSchema,
  PharmacyCashQuerySchema,
  RecordPharmacyCashDepositRequestSchema,
  PHARMACY_COD_MAX_PAISE,
} from './index';

const staffId = 'a'.repeat(24);

describe('pharmacy cash on delivery contract (PH-101)', () => {
  it('deliver takes an optional cash amount and nothing else', () => {
    expect(DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456' }).success).toBe(true);
    expect(
      DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456', cashCollectedPaise: 11000 })
        .success,
    ).toBe(true);
    expect(
      DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456', cashCollectedPaise: -1 })
        .success,
    ).toBe(false);
    expect(DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456', x: 1 }).success).toBe(
      false,
    );
  });

  it('takes an optional handover record: who received it, their relation and a note (DL-01)', () => {
    const parse = (x: Record<string, unknown>) =>
      DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456', ...x });
    expect(
      parse({ receivedBy: 'Ramesh', relation: 'neighbour', note: 'Left with the guard' }).success,
    ).toBe(true);
    expect(parse({ receivedBy: 'Ramesh, neighbour' }).success).toBe(true);
    expect(parse({ relation: 'family' }).success).toBe(true);
    expect(parse({ note: 'Gate 2' }).success).toBe(true);
    expect(parse({ receivedBy: 'a'.repeat(80) }).success).toBe(true);
    expect(parse({ receivedBy: 'a'.repeat(81) }).success).toBe(false);
    expect(parse({ note: 'a'.repeat(140) }).success).toBe(true);
    expect(parse({ note: 'a'.repeat(141) }).success).toBe(false);
    expect(parse({ relation: 'friend' }).success).toBe(false);
    for (const relation of ['patient', 'family', 'neighbour', 'security', 'other']) {
      expect(parse({ relation }).success).toBe(true);
    }
    expect(parse({ receivedBy: 'call 98765 43210' }).success).toBe(false);
    expect(parse({ note: 'ring 98765-43210' }).success).toBe(false);
  });

  it('checks the cash query, the deposit and the manual refund', () => {
    expect(PharmacyCashQuerySchema.safeParse({ date: '2026-11-29' }).success).toBe(true);
    expect(PharmacyCashQuerySchema.safeParse({ date: '29-11-2026' }).success).toBe(false);
    const deposit = { staffId, date: '2026-11-29', amountPaise: 5000, reference: 'RCPT-0001' };
    expect(RecordPharmacyCashDepositRequestSchema.safeParse(deposit).success).toBe(true);
    expect(
      RecordPharmacyCashDepositRequestSchema.safeParse({ ...deposit, amountPaise: 0 }).success,
    ).toBe(false);
    expect(
      RecordPharmacyCashDepositRequestSchema.safeParse({ ...deposit, reference: '' }).success,
    ).toBe(false);
    const refund = { amountPaise: 2000, reason: 'Damaged item', reference: 'CASH-1' };
    expect(CodRefundPharmacyOrderRequestSchema.safeParse(refund).success).toBe(true);
    expect(CodRefundPharmacyOrderRequestSchema.safeParse({ ...refund, reason: 'x' }).success).toBe(
      false,
    );
  });

  it('the placeholder COD limit is Rs 2,000', () => {
    expect(PHARMACY_COD_MAX_PAISE).toBe(200000);
  });
});
