import type { InvoiceSnapshot } from './pharmacy-invoice.schema';
import { invoiceTotals } from './pharmacy-invoice-math';
import { renderInvoicePdf } from './pharmacy-invoice-pdf';
import { SimplePdf, pdfStrings, textWidth, toWinAnsi } from './pharmacy-pdf';

function snapshot(lines = 3, over: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot {
  const t = invoiceTotals(
    Array.from({ length: lines }, (_, i) => ({
      name: `Medicine ${i + 1}`,
      strength: '500 mg',
      packSize: 'Strip of 10',
      hsn: '3004',
      qty: i + 1,
      pricePaise: 2799 + i,
      gstPercent: i % 2 === 0 ? 12 : 5,
    })),
    true,
  );
  return {
    shop: {
      name: 'Sharma Medical Store',
      addressLine: '12 Civil Lines',
      city: 'Bareilly',
      state: 'Uttar Pradesh',
      pincode: '243001',
      gstNumber: '09ABCDE1234F1Z5',
      licenceNumber: 'UP-DL-1234',
    },
    buyer: {
      name: 'Anita Verma',
      addressLines: ['5 Gandhi Road', 'Bareilly, Uttar Pradesh, 243001'],
      state: 'Uttar Pradesh',
    },
    deliveredOn: '2026-11-27',
    lines: t.lines,
    taxByRate: t.taxByRate,
    intraState: true,
    itemsPaise: t.itemsPaise,
    taxablePaise: t.taxablePaise,
    gstPaise: t.gstPaise,
    deliveryFeePaise: 3000,
    totalPaise: t.itemsPaise + 3000,
    ...over,
  };
}

const render = (s: InvoiceSnapshot) =>
  renderInvoicePdf({
    number: 'PH/A1B2C3/2026-27/000007',
    orderNumber: 'PH-20261127-4821',
    snapshot: s,
  });

describe('the invoice PDF (PH-63)', () => {
  it('is a well formed PDF whose cross reference table points at its objects', () => {
    const pdf = render(snapshot());
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    entries.forEach((offset, i) => {
      expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
  });

  it('prints the seller, the buyer, the numbers, HSN, rates and totals', () => {
    const strings = pdfStrings(render(snapshot())).join('\n');
    for (const s of [
      'TAX INVOICE',
      'Invoice no. PH/A1B2C3/2026-27/000007',
      'Date 27-11-2026',
      'Sharma Medical Store',
      'GSTIN: 09ABCDE1234F1Z5',
      'Drug licence no.: UP-DL-1234',
      'Anita Verma',
      'Order no.: PH-20261127-4821',
      '3004',
      '12%',
      '5%',
      'CGST',
      'SGST',
      'Delivery fee (no GST)',
      '30.00',
    ]) {
      expect(strings).toContain(s);
    }
    expect(strings).not.toContain('IGST');
  });

  it('shows IGST for a sale to another state, and a shop without GST as not registered', () => {
    const s = snapshot(2, { intraState: false });
    s.shop.gstNumber = null;
    const strings = pdfStrings(render(s)).join('\n');
    expect(strings).toContain('IGST');
    expect(strings).not.toContain('CGST');
    expect(strings).toContain('GSTIN: not registered');
  });

  it('carries no delivery code, payment id or internal id', () => {
    const text = render(snapshot()).toString('latin1');
    expect(text).not.toMatch(/otp|razorpay|payment|pay_|order_/i);
    expect(text).not.toMatch(/[a-f0-9]{24}/);
  });

  it('is the same document every time for the same invoice', () => {
    const s = snapshot(5);
    expect(render(s).equals(render(s))).toBe(true);
  });

  it('runs onto more pages for a long order and keeps every line', () => {
    const pdf = render(snapshot(60));
    const text = pdf.toString('latin1');
    expect(Number(/\/Count (\d+)/.exec(text)![1])).toBeGreaterThanOrEqual(2);
    expect(pdfStrings(pdf).filter((s) => s.startsWith('Medicine ')).length).toBe(60);
  });

  it('prints what Helvetica cannot as a question mark, and escapes brackets', () => {
    expect(toWinAnsi('Rs ₹ 5 अ')).toBe('Rs Rs. 5 ?');
    const s = snapshot(1);
    s.buyer.name = 'A (B) \\ C';
    expect(pdfStrings(render(s))).toContain('A (B) \\ C');
  });

  it('measures text so numbers can be right-aligned', () => {
    expect(textWidth('1,000.00', 9)).toBeGreaterThan(textWidth('1.00', 9));
    expect(new SimplePdf().build('empty').length).toBeGreaterThan(100);
  });
});
