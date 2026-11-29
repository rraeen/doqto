import type { InvoiceSnapshot } from './pharmacy-invoice.schema';
import { formatAmount } from './pharmacy-invoice-math';
import { PAGE_HEIGHT, SimplePdf } from './pharmacy-pdf';

const LEFT = 40;
const RIGHT = 555;
const BOTTOM = PAGE_HEIGHT - 50;

/** `2026-11-28` as `28-11-2026`. */
const dmy = (day: string): string => day.split('-').reverse().join('-');

const rs = (paise: number): string => formatAmount(paise);

/** What to print for a product line: `Name, 500 mg, Strip of 15`. */
const describe = (l: InvoiceSnapshot['lines'][number]): string =>
  [l.name, l.strength, l.packSize].filter(Boolean).join(', ');

/** Cuts text to about `max` characters so a long name cannot run into the next column. */
const fit = (s: string, max: number): string => (s.length > max ? s.slice(0, max - 1) + '.' : s);

/**
 * Draws the tax invoice (PH-63) from its snapshot. The same snapshot always gives the same pages,
 * so a download today and next year are the same document. It prints only what the snapshot has:
 * no payment ids, no delivery code, no internal ids.
 */
export function renderInvoicePdf(opts: {
  number: string;
  orderNumber: string;
  snapshot: InvoiceSnapshot;
  /** `cod` prints "Payment: cash on delivery" (PH-101). */
  paymentMethod?: 'online' | 'cod';
}): Buffer {
  const { snapshot: s } = opts;
  const pdf = new SimplePdf();
  let page = pdf.addPage();
  let y = 50;

  const header = () => {
    page.text(LEFT, y, 'TAX INVOICE', { size: 16, bold: true });
    page.text(RIGHT, y, `Invoice no. ${opts.number}`, { size: 10, bold: true, align: 'right' });
    y += 16;
    page.text(RIGHT, y, `Date ${dmy(s.deliveredOn)}`, { align: 'right' });
    y += 4;
  };
  header();

  // Seller and buyer side by side.
  y += 14;
  const top = y;
  page.text(LEFT, y, 'Sold by', { size: 8 });
  y += 12;
  page.text(LEFT, y, s.shop.name, { size: 11, bold: true });
  y += 12;
  page.text(LEFT, y, s.shop.addressLine);
  y += 11;
  page.text(LEFT, y, [s.shop.city, s.shop.state, s.shop.pincode].filter(Boolean).join(', '));
  y += 11;
  page.text(LEFT, y, `GSTIN: ${s.shop.gstNumber ?? 'not registered'}`);
  y += 11;
  page.text(LEFT, y, `Drug licence no.: ${s.shop.licenceNumber}`);
  const sellerEnd = y;

  y = top;
  const bx = 320;
  page.text(bx, y, 'Billed and delivered to', { size: 8 });
  y += 12;
  page.text(bx, y, s.buyer.name ?? 'Customer', { size: 11, bold: true });
  for (const line of s.buyer.addressLines) {
    y += 11;
    page.text(bx, y, fit(line, 48));
  }
  y += 11;
  page.text(bx, y, `Order no.: ${opts.orderNumber}`);
  if (opts.paymentMethod === 'cod') {
    y += 11;
    page.text(bx, y, 'Payment: cash on delivery');
  }
  y = Math.max(y, sellerEnd) + 18;

  // Items table.
  const cols = {
    n: LEFT,
    item: LEFT + 18,
    hsn: 270,
    qty: 318,
    price: 372,
    taxable: 436,
    rate: 464,
    gst: 505,
    amount: RIGHT,
  };
  const tableHead = () => {
    page.line(LEFT, y - 11, RIGHT, y - 11, 0.8);
    page.text(cols.n, y, '#', { bold: true, size: 8 });
    page.text(cols.item, y, 'Item', { bold: true, size: 8 });
    page.text(cols.hsn, y, 'HSN', { bold: true, size: 8 });
    page.text(cols.qty, y, 'Qty', { bold: true, size: 8, align: 'right' });
    page.text(cols.price, y, 'Price (incl.)', { bold: true, size: 8, align: 'right' });
    page.text(cols.taxable, y, 'Taxable', { bold: true, size: 8, align: 'right' });
    page.text(cols.rate, y, 'GST %', { bold: true, size: 8, align: 'right' });
    page.text(cols.gst, y, 'GST', { bold: true, size: 8, align: 'right' });
    page.text(cols.amount, y, 'Amount', { bold: true, size: 8, align: 'right' });
    y += 5;
    page.line(LEFT, y, RIGHT, y, 0.8);
    y += 12;
  };
  tableHead();

  s.lines.forEach((l, i) => {
    if (y > BOTTOM - 30) {
      page = pdf.addPage();
      y = 50;
      header();
      y += 24;
      tableHead();
    }
    page.text(cols.n, y, String(i + 1), { size: 8 });
    page.text(cols.item, y, fit(describe(l), 42), { size: 8 });
    page.text(cols.hsn, y, l.hsn ?? '-', { size: 8 });
    page.text(cols.qty, y, String(l.qty), { size: 8, align: 'right' });
    page.text(cols.price, y, rs(l.unitPricePaise), { size: 8, align: 'right' });
    page.text(cols.taxable, y, rs(l.taxablePaise), { size: 8, align: 'right' });
    page.text(cols.rate, y, `${l.gstPercent}%`, { size: 8, align: 'right' });
    page.text(cols.gst, y, rs(l.gstPaise), { size: 8, align: 'right' });
    page.text(cols.amount, y, rs(l.linePaise), { size: 8, align: 'right' });
    y += 13;
  });
  page.line(LEFT, y - 4, RIGHT, y - 4, 0.5);
  y += 10;

  // Totals and tax by rate need room together.
  if (y > BOTTOM - 140) {
    page = pdf.addPage();
    y = 50;
    header();
    y += 24;
  }
  const money = (label: string, value: string, bold = false) => {
    page.text(RIGHT - 110, y, label, { size: bold ? 10 : 9, bold, align: 'right' });
    page.text(RIGHT, y, value, { size: bold ? 10 : 9, bold, align: 'right' });
    y += bold ? 15 : 13;
  };
  money('Items (GST included)', rs(s.itemsPaise));
  money('Delivery fee (no GST)', rs(s.deliveryFeePaise));
  page.line(RIGHT - 220, y - 8, RIGHT, y - 8, 0.5);
  money('Total (Rs.)', rs(s.totalPaise), true);

  y += 8;
  page.text(LEFT, y, 'Tax summary', { bold: true });
  y += 13;
  page.text(LEFT, y, 'GST %', { size: 8, bold: true });
  page.text(150, y, 'Taxable value', { size: 8, bold: true, align: 'right' });
  const taxCols = s.intraState
    ? [
        { label: 'CGST', x: 230, pick: (r: InvoiceSnapshot['taxByRate'][number]) => r.cgstPaise },
        { label: 'SGST', x: 300, pick: (r: InvoiceSnapshot['taxByRate'][number]) => r.sgstPaise },
      ]
    : [{ label: 'IGST', x: 230, pick: (r: InvoiceSnapshot['taxByRate'][number]) => r.igstPaise }];
  for (const c of taxCols) page.text(c.x, y, c.label, { size: 8, bold: true, align: 'right' });
  page.text(370, y, 'Total tax', { size: 8, bold: true, align: 'right' });
  y += 11;
  for (const r of s.taxByRate) {
    page.text(LEFT, y, `${r.gstPercent}%`, { size: 8 });
    page.text(150, y, rs(r.taxablePaise), { size: 8, align: 'right' });
    for (const c of taxCols) page.text(c.x, y, rs(c.pick(r)), { size: 8, align: 'right' });
    page.text(370, y, rs(r.gstPaise), { size: 8, align: 'right' });
    y += 11;
  }
  page.line(LEFT, y - 3, 370, y - 3, 0.5);
  page.text(LEFT, y + 5, 'Total', { size: 8, bold: true });
  page.text(150, y + 5, rs(s.taxablePaise), { size: 8, bold: true, align: 'right' });
  page.text(370, y + 5, rs(s.gstPaise), { size: 8, bold: true, align: 'right' });
  y += 28;
  page.text(LEFT, y, 'Prices are inclusive of GST. This is a computer generated invoice.', {
    size: 8,
  });

  return pdf.build(`Tax invoice ${opts.number}`);
}
