import { computePharmacyBill } from '@doqto/shared';
import {
  creditShare,
  financialYear,
  formatAmount,
  invoiceNumber,
  invoiceTotals,
  istDay,
  monthRange,
  shopCodeOf,
  splitTax,
  type InvoiceItemInput,
} from './pharmacy-invoice-math';

const item = (
  pricePaise: number,
  qty: number,
  gstPercent: number,
  name = 'Item',
): InvoiceItemInput => ({
  name,
  strength: null,
  packSize: null,
  hsn: '3004',
  qty,
  pricePaise,
  gstPercent,
});

describe('invoice arithmetic (PH-63)', () => {
  it('takes the tax out of a GST-inclusive price, per line, in whole paise', () => {
    const t = invoiceTotals([item(11200, 1, 12)], true);
    expect(t.lines[0]).toMatchObject({ linePaise: 11200, gstPaise: 1200, taxablePaise: 10000 });
  });

  it('mixed rates and odd paise: line taxes add up to the total tax, which is the order bill tax', () => {
    const items = [
      item(2799, 3, 18),
      item(3333, 7, 12),
      item(101, 1, 5),
      item(999, 11, 5),
      item(50, 1, 0),
    ];
    const t = invoiceTotals(items, false);
    const lineTaxSum = t.lines.reduce((n, l) => n + l.gstPaise, 0);
    expect(t.gstPaise).toBe(lineTaxSum);
    expect(t.taxByRate.reduce((n, r) => n + r.gstPaise, 0)).toBe(lineTaxSum);
    expect(t.taxByRate.reduce((n, r) => n + r.taxablePaise, 0)).toBe(t.taxablePaise);
    // The invoice and the cart agree to the paisa.
    const bill = computePharmacyBill(
      items.map((i) => ({
        mrpPaise: i.pricePaise,
        pricePaise: i.pricePaise,
        gstPercent: i.gstPercent,
        qty: i.qty,
        issue: null,
      })),
      { deliveryFeePaise: 3000, freeDeliveryAbovePaise: null, minOrderPaise: 0 },
    );
    expect(t.gstPaise).toBe(bill.gstIncludedPaise);
    expect(t.itemsPaise).toBe(bill.itemsPaise);
    // Taxable value plus tax is the amount paid, line by line and in total.
    for (const l of t.lines) expect(l.taxablePaise + l.gstPaise).toBe(l.linePaise);
    expect(t.taxablePaise + t.gstPaise).toBe(t.itemsPaise);
  });

  it('groups by rate in ascending order and keeps every number an integer', () => {
    const t = invoiceTotals(
      [item(1000, 1, 18), item(1000, 2, 5), item(333, 1, 18), item(77, 3, 5)],
      true,
    );
    expect(t.taxByRate.map((r) => r.gstPercent)).toEqual([5, 18]);
    for (const r of t.taxByRate) {
      for (const v of [r.taxablePaise, r.gstPaise, r.cgstPaise, r.sgstPaise, r.igstPaise]) {
        expect(Number.isInteger(v)).toBe(true);
      }
    }
  });

  it('splits tax in two halves inside the state (an odd paisa to SGST) and as IGST outside', () => {
    expect(splitTax(1281, true)).toEqual({ cgstPaise: 640, sgstPaise: 641, igstPaise: 0 });
    expect(splitTax(1200, true)).toEqual({ cgstPaise: 600, sgstPaise: 600, igstPaise: 0 });
    expect(splitTax(1281, false)).toEqual({ cgstPaise: 0, sgstPaise: 0, igstPaise: 1281 });
    const t = invoiceTotals([item(2799, 3, 18)], true);
    const r = t.taxByRate[0]!;
    expect(r.cgstPaise + r.sgstPaise).toBe(r.gstPaise);
  });

  it('a zero rate has no tax', () => {
    const t = invoiceTotals([item(5000, 2, 0)], true);
    expect(t.gstPaise).toBe(0);
    expect(t.taxablePaise).toBe(10000);
  });
});

describe('financial year, numbers and dates', () => {
  it('runs April to March by the IST day', () => {
    expect(financialYear('2026-04-01')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
    expect(financialYear('2099-12-31')).toBe('2099-00');
    expect(financialYear('2026-01-15')).toBe('2025-26');
  });

  it('takes the IST day of an instant (18:30 UTC is already tomorrow in India)', () => {
    expect(istDay(new Date('2027-03-31T18:29:59Z'))).toBe('2027-03-31');
    expect(istDay(new Date('2027-03-31T18:30:00Z'))).toBe('2027-04-01');
  });

  it('numbers as PH/<code>/<year>/<6 digits>', () => {
    expect(invoiceNumber('A1B2C3', '2026-27', 123)).toBe('PH/A1B2C3/2026-27/000123');
    expect(shopCodeOf('000000000000000000a1b2c3')).toBe('A1B2C3');
  });

  it('writes Indian digit grouping, two decimals and signs', () => {
    expect(formatAmount(0)).toBe('0.00');
    expect(formatAmount(5)).toBe('0.05');
    expect(formatAmount(99999)).toBe('999.99');
    expect(formatAmount(100000)).toBe('1,000.00');
    expect(formatAmount(12345678)).toBe('1,23,456.78');
    expect(formatAmount(-250)).toBe('-2.50');
  });

  it('knows the IST edges of a month', () => {
    const nov = monthRange('2026-11');
    expect(nov.start.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(nov.end.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(monthRange('2026-12').end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('a refund credit carries tax in proportion, and all of it for a full refund', () => {
    expect(creditShare(15000, 15000, 1234)).toEqual({ taxablePaise: 13766, gstPaise: 1234 });
    expect(creditShare(7500, 15000, 1234)).toEqual({ taxablePaise: 6883, gstPaise: 617 });
    expect(creditShare(1, 15000, 1234)).toEqual({ taxablePaise: 1, gstPaise: 0 });
  });
});
