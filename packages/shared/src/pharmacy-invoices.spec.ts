import {
  CONTRACT_VERSION,
  ENDPOINTS,
  PHARMACY_GST_EXPORT_COLUMNS,
  PHARMACY_INVOICE_NUMBER_REGEX,
  PharmacyGstExportQuerySchema,
} from './index';

describe('pharmacy invoices contract (6.30.0)', () => {
  it('is version 6.30 or later', () => expect(CONTRACT_VERSION).toMatch(/^6\.(3\d|[4-9]\d)\./));

  it('the GST export needs a real month and nothing else', () => {
    expect(PharmacyGstExportQuerySchema.parse({ month: '2026-11' }).month).toBe('2026-11');
    for (const bad of ['2026-13', '2026-00', '26-11', '2026-1', 'november', '']) {
      expect(PharmacyGstExportQuerySchema.safeParse({ month: bad }).success).toBe(false);
    }
    expect(PharmacyGstExportQuerySchema.safeParse({}).success).toBe(false);
    expect(PharmacyGstExportQuerySchema.safeParse({ month: '2026-11', x: 1 }).success).toBe(false);
  });

  it('invoice numbers have the shop, the financial year and six digits', () => {
    expect(PHARMACY_INVOICE_NUMBER_REGEX.test('PH/A1B2C3/2026-27/000123')).toBe(true);
    expect(PHARMACY_INVOICE_NUMBER_REGEX.test('PH/A1B2C3/2026-27/123')).toBe(false);
    expect(PHARMACY_INVOICE_NUMBER_REGEX.test('PH/a1b2c3/2026-27/000123')).toBe(false);
  });

  it('has the CSV columns and the paths', () => {
    expect(PHARMACY_GST_EXPORT_COLUMNS).toHaveLength(13);
    expect(ENDPOINTS.myPharmacyOrders.invoice('x')).toBe('/me/pharmacy-orders/x/invoice');
    expect(ENDPOINTS.consolePharmacy.orderInvoice('u', 'o')).toBe(
      '/console/workspaces/u/pharmacy/orders/o/invoice',
    );
    expect(ENDPOINTS.consolePharmacy.gstExport('u')).toBe(
      '/console/workspaces/u/pharmacy/gst-export',
    );
  });
});
