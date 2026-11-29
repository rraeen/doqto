import { pharmacyGstIncludedPaise } from '@doqto/shared';

/**
 * Tax invoice arithmetic (PH-63). Catalogue and order prices include GST, so for each line the
 * tax is `pharmacyGstIncludedPaise(line amount, rate)` (the same rounding the cart and the order
 * bill use) and the taxable value is what is left. Rounding happens once per line, in whole
 * paise, and every total is the sum of the lines: the tax on the invoice always equals the sum of
 * its line taxes, and equals `bill.gstIncludedPaise` of the order. The delivery fee carries no GST
 * in this version (the cart contract has none); it is shown on its own line, outside the tax.
 */

export interface InvoiceItemInput {
  name: string;
  strength: string | null;
  packSize: string | null;
  hsn: string | null;
  qty: number;
  /** The selling price of one unit, GST included. */
  pricePaise: number;
  gstPercent: number;
}

export interface InvoiceLine {
  name: string;
  strength: string | null;
  packSize: string | null;
  hsn: string | null;
  qty: number;
  unitPricePaise: number;
  taxablePaise: number;
  gstPercent: number;
  gstPaise: number;
  /** `unitPricePaise * qty`: taxable value plus tax. */
  linePaise: number;
}

export interface TaxByRate {
  gstPercent: number;
  taxablePaise: number;
  gstPaise: number;
  /** Intra-state sale: the tax is split in two halves (an odd paisa goes to SGST). */
  cgstPaise: number;
  sgstPaise: number;
  /** Inter-state sale: all of it. */
  igstPaise: number;
}

export interface InvoiceTotals {
  lines: InvoiceLine[];
  taxByRate: TaxByRate[];
  itemsPaise: number;
  taxablePaise: number;
  gstPaise: number;
}

export function invoiceLines(items: readonly InvoiceItemInput[]): InvoiceLine[] {
  return items.map((i) => {
    const linePaise = i.pricePaise * i.qty;
    const gstPaise = pharmacyGstIncludedPaise(linePaise, i.gstPercent);
    return {
      name: i.name,
      strength: i.strength,
      packSize: i.packSize,
      hsn: i.hsn,
      qty: i.qty,
      unitPricePaise: i.pricePaise,
      taxablePaise: linePaise - gstPaise,
      gstPercent: i.gstPercent,
      gstPaise,
      linePaise,
    };
  });
}

/** Splits a tax amount: CGST and SGST halves for a sale inside the state, IGST for one outside. */
export function splitTax(
  gstPaise: number,
  intraState: boolean,
): Pick<TaxByRate, 'cgstPaise' | 'sgstPaise' | 'igstPaise'> {
  if (!intraState) return { cgstPaise: 0, sgstPaise: 0, igstPaise: gstPaise };
  const cgstPaise = Math.floor(gstPaise / 2);
  return { cgstPaise, sgstPaise: gstPaise - cgstPaise, igstPaise: 0 };
}

export function invoiceTotals(
  items: readonly InvoiceItemInput[],
  intraState: boolean,
): InvoiceTotals {
  const lines = invoiceLines(items);
  const byRate = new Map<number, { taxable: number; gst: number }>();
  for (const l of lines) {
    const r = byRate.get(l.gstPercent) ?? { taxable: 0, gst: 0 };
    r.taxable += l.taxablePaise;
    r.gst += l.gstPaise;
    byRate.set(l.gstPercent, r);
  }
  const taxByRate = [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([gstPercent, r]) => ({
      gstPercent,
      taxablePaise: r.taxable,
      gstPaise: r.gst,
      ...splitTax(r.gst, intraState),
    }));
  return {
    lines,
    taxByRate,
    itemsPaise: lines.reduce((n, l) => n + l.linePaise, 0),
    taxablePaise: lines.reduce((n, l) => n + l.taxablePaise, 0),
    gstPaise: lines.reduce((n, l) => n + l.gstPaise, 0),
  };
}

// ---- Dates and numbers ---------------------------------------------------------------------------

const IST_OFFSET_MS = 330 * 60_000;

/** `YYYY-MM-DD` of an instant in IST. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The Indian financial year of an IST day: `2026-27` for 1 April 2026 to 31 March 2027. */
export function financialYear(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** `PH/<shop code>/<financial year>/<6 digit serial>`. */
export const invoiceNumber = (shopCode: string, fy: string, seq: number): string =>
  `PH/${shopCode}/${fy}/${String(seq).padStart(6, '0')}`;

/** A short stable code for a shop: the last 6 characters of its unit id, upper case. */
export const shopCodeOf = (unitId: string): string => unitId.slice(-6).toUpperCase();

/** `1,23,456.50`, Indian digit grouping, no currency sign. */
export function formatAmount(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const whole = String(Math.floor(abs / 100));
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}${rest ? rest + ',' : ''}${last3}.${String(abs % 100).padStart(2, '0')}`;
}

/** The whole month as the IST instants `[start, end)` of `YYYY-MM`. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return {
    start: new Date(`${month}-01T00:00:00+05:30`),
    end: new Date(`${next}-01T00:00:00+05:30`),
  };
}

/** The money of one refund as tax and taxable value, in proportion to the invoice. */
export function creditShare(
  refundPaise: number,
  invoiceTotalPaise: number,
  invoiceGstPaise: number,
): { taxablePaise: number; gstPaise: number } {
  const gstPaise =
    refundPaise >= invoiceTotalPaise || invoiceTotalPaise === 0
      ? invoiceGstPaise
      : Math.round((refundPaise * invoiceGstPaise) / invoiceTotalPaise);
  return { taxablePaise: refundPaise - gstPaise, gstPaise };
}
