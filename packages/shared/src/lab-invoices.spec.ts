import { ENDPOINTS } from './endpoints';
import {
  LAB_REVENUE_MAX_DAYS,
  LabInvoiceSchema,
  LabRevenueQuerySchema,
  labRevenueDays,
  labTaxIncludedPaise,
} from './lab-invoices';

const id = 'a'.repeat(24);

describe('lab invoices and revenue contract (LB-38)', () => {
  it('counts days inclusively and bounds the range', () => {
    expect(labRevenueDays('2026-11-01', '2026-11-01')).toBe(1);
    expect(LabRevenueQuerySchema.safeParse({}).success).toBe(true);
    expect(LabRevenueQuerySchema.safeParse({ from: '2026-11-02', to: '2026-11-01' }).success).toBe(
      false,
    );
    const to = new Date(Date.parse('2026-01-01T00:00:00Z') + LAB_REVENUE_MAX_DAYS * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(LabRevenueQuerySchema.safeParse({ from: '2026-01-01', to }).success).toBe(false);
    expect(LabRevenueQuerySchema.safeParse({ from: '2026-01-01', x: 1 }).success).toBe(false);
  });

  it('assumes no tax unless a percent is set', () => {
    expect(labTaxIncludedPaise(100_000, 0)).toBe(0);
    expect(labTaxIncludedPaise(11_800, 18)).toBe(1800);
  });

  it('an invoice always says the tax is pending an accountant', () => {
    const inv = {
      number: 'LI/AAAAAA/2026-27/000001',
      bookingCode: 'ABC123',
      issuedOn: '2026-11-30',
      lab: { name: 'Lab', address: 'Road', city: 'Pune' },
      patientName: 'Asha',
      lines: [{ name: 'CBC', pricePaise: 40_000 }],
      adjustmentPaise: 0,
      totalPaise: 40_000,
      paymentMethod: 'online',
      paymentMode: null,
      taxPercent: 0,
      taxPaise: 0,
      taxablePaise: 40_000,
      taxStatus: 'pending_accountant',
      refund: null,
    };
    expect(LabInvoiceSchema.parse(inv)).toEqual(inv);
    expect(LabInvoiceSchema.safeParse({ ...inv, taxStatus: 'final' }).success).toBe(false);
  });

  it('has the routes', () => {
    expect(ENDPOINTS.consoleLab.revenue(id)).toBe(`/console/workspaces/${id}/lab/revenue`);
    expect(ENDPOINTS.consoleLab.invoice(id, id)).toBe(
      `/console/workspaces/${id}/lab/bookings/${id}/invoice`,
    );
    expect(ENDPOINTS.myLabBookingInvoice(id)).toBe(`/me/lab-bookings/${id}/invoice`);
  });
});
