import {
  PHARMACY_IMPORT_COLUMNS,
  PHARMACY_IMPORT_ROWS_MAX,
  type CreatePharmacyProductRequest,
  type UpdatePharmacyProductRequest,
  type Workspace,
} from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { UploadedBlob } from '../common/http/upload';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { neutraliseFormula, parseCsv, toCsv } from './pharmacy-csv';
import { importTemplateCsv, PharmacyImportService } from './pharmacy-import.service';
import type { PharmacyProductsService } from './pharmacy-products.service';
import type { PharmacyStockService, StockChange } from './pharmacy-stock.service';

const unitId = new Types.ObjectId().toHexString();
const accountId = new Types.ObjectId().toHexString();
const HEADER = PHARMACY_IMPORT_COLUMNS.join(',');

/** One CSV line in column order from named values; the rest stay empty. */
function line(values: Partial<Record<(typeof PHARMACY_IMPORT_COLUMNS)[number], string>>): string {
  return PHARMACY_IMPORT_COLUMNS.map((c) => {
    const v = values[c] ?? '';
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }).join(',');
}
const good = (extra: Parameters<typeof line>[0] = {}) =>
  line({
    sku: 'A1',
    name: 'Vitamin C',
    form: 'tablet',
    mrp: '120',
    price: '99.5',
    category: 'Vitamins',
    stock: '10',
    ...extra,
  });

const file = (text: string | Buffer): UploadedBlob => {
  const buffer = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
  return { buffer, size: buffer.length, mimetype: 'text/csv', originalname: 'p.csv' };
};

function setup(
  opts: { member?: boolean; ws?: Partial<Workspace>; existing?: Record<string, string> } = {},
) {
  const vitamins = new Types.ObjectId();
  const inserted: CreatePharmacyProductRequest[] = [];
  const updated: { id: string; input: UpdatePharmacyProductRequest }[] = [];
  const adjusted: StockChange[] = [];
  const q = <T>(v: T) => ({
    exec: () => Promise.resolve(v),
    select: () => ({ exec: () => Promise.resolve(v) }),
  });
  const existing = opts.existing ?? {};
  const products = {
    find: () =>
      q(Object.entries(existing).map(([sku, id]) => ({ sku, _id: new Types.ObjectId(id) }))),
  };
  const categories = {
    find: () => q([{ _id: vitamins, name: 'Vitamins', slug: 'vitamins' }]),
  };
  const accounts = { findById: () => q({ name: 'Asha' }) };
  const productsService = {
    insert: (_a: string, _u: string, input: CreatePharmacyProductRequest) => {
      inserted.push(input);
      return Promise.resolve({ id: new Types.ObjectId().toHexString() });
    },
    applyUpdate: (_u: string, id: string, input: UpdatePharmacyProductRequest) => {
      updated.push({ id, input });
      return Promise.resolve({ id });
    },
  } as unknown as PharmacyProductsService;
  const stock = {
    adjustStock: (c: StockChange) => {
      adjusted.push(c);
      return Promise.resolve({});
    },
  } as unknown as PharmacyStockService;
  const workspaces = {
    open: () =>
      opts.member === false
        ? Promise.reject(AppException.notFound('Service not found'))
        : Promise.resolve({
            id: unitId,
            kind: 'pharmacy',
            status: 'verified',
            role: 'owner',
            permissions: [],
            ...opts.ws,
          }),
  } as unknown as WorkspacesService;
  const service = new PharmacyImportService(
    products as never,
    categories as never,
    accounts as never,
    productsService,
    stock,
    workspaces,
  );
  return { service, inserted, updated, adjusted, vitamins };
}

const run = (s: PharmacyImportService, text: string | Buffer) =>
  s.import(accountId, unitId, file(text));

describe('PharmacyImportService', () => {
  it('imports a valid file: rupees to paise, category by name, opening stock as an import movement', async () => {
    const { service, inserted, adjusted, vitamins } = setup();
    const r = await run(
      service,
      [HEADER, good(), good({ sku: 'A2', name: 'Zinc', category: 'VITAMINS' })].join('\r\n'),
    );
    expect(r).toMatchObject({ total: 2, created: 2, updated: 0, skipped: 0, errors: [] });
    expect(inserted[0]).toMatchObject({
      sku: 'A1',
      mrpPaise: 12000,
      pricePaise: 9950,
      categoryId: vitamins.toHexString(),
      stock: 0,
      gstPercent: 12,
    });
    expect(adjusted).toHaveLength(2);
    expect(adjusted[0]).toMatchObject({ delta: 10, reason: 'import' });
  });

  it('skips bad rows with their row number and field, and imports the good ones', async () => {
    const { service, inserted } = setup();
    const text = [
      HEADER,
      good(),
      good({ sku: 'B', price: '150' }),
      good({ sku: 'C', mrp: 'abc' }),
      good({ sku: 'D', category: 'Nope' }),
      good({ sku: 'E', gstPercent: '7' }),
      good({ sku: 'F', form: 'spaceship' }),
      good({ sku: 'G', stock: '-3' }),
      good({ sku: 'H', prescriptionRequired: 'maybe' }),
      good({ sku: 'OK', name: 'Calcium' }),
    ].join('\n');
    const r = await run(service, text);
    expect(r).toMatchObject({ total: 9, created: 2, skipped: 7 });
    expect(inserted.map((i) => i.sku)).toEqual(['A1', 'OK']);
    const by = (row: number) => r.errors.filter((e) => e.row === row);
    expect(by(3)[0]).toMatchObject({ field: 'price' });
    expect(by(4)[0]).toMatchObject({ field: 'mrp' });
    expect(by(5)[0]).toMatchObject({ field: 'category' });
    expect(by(6)[0]).toMatchObject({ field: 'gstPercent' });
    expect(by(7)[0]).toMatchObject({ field: 'form' });
    expect(by(8)[0]).toMatchObject({ field: 'stock' });
    expect(by(9)[0]).toMatchObject({ field: 'prescriptionRequired' });
  });

  it('refuses a wrong, missing, unknown or repeated header column with VALIDATION_FAILED', async () => {
    const { service } = setup();
    for (const header of [
      'sku,name',
      HEADER + ',extra',
      HEADER.replace('mrp', 'MRP'),
      HEADER + ',sku',
    ]) {
      await expect(run(service, header + '\n' + good())).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
  });

  it('accepts the columns in any order', async () => {
    const { service, inserted } = setup();
    const r = await run(
      service,
      'name,sku,form,mrp,price,gstPercent,brand,generic,strength,packSize,category,hsn,prescriptionRequired,stock,lowStockAt\nTonic,T1,syrup,50,40,,,,,,,,,,',
    );
    expect(r.created).toBe(1);
    expect(inserted[0]).toMatchObject({ name: 'Tonic', sku: 'T1', form: 'syrup' });
  });

  it('skips the second use of a SKU inside the file', async () => {
    const { service, inserted } = setup();
    const r = await run(service, [HEADER, good(), good({ name: 'Other' })].join('\n'));
    expect(r).toMatchObject({ created: 1, skipped: 1 });
    expect(r.errors[0]).toMatchObject({ row: 3, field: 'sku' });
    expect(r.errors[0]?.message).toContain('row 2');
    expect(inserted).toHaveLength(1);
  });

  it('re-import updates a known SKU, keeps its stock and never adds a duplicate', async () => {
    const id = new Types.ObjectId().toHexString();
    const { service, inserted, updated, adjusted } = setup({ existing: { A1: id } });
    const r = await run(service, [HEADER, good({ price: '90', stock: '999' })].join('\n'));
    expect(r).toMatchObject({ created: 0, updated: 1, skipped: 0 });
    expect(inserted).toHaveLength(0);
    expect(adjusted).toHaveLength(0);
    expect(updated[0]?.id).toBe(id);
    expect(updated[0]?.input).toMatchObject({ pricePaise: 9000 });
    expect(updated[0]?.input).not.toHaveProperty('stock');
  });

  it('skips a restricted-drug row, in any case and in brand or generic', async () => {
    const { service, inserted } = setup();
    const r = await run(
      service,
      [
        HEADER,
        good({ sku: 'R1', name: 'TRAMADOL 50' }),
        good({ sku: 'R2', generic: 'alprazolam' }),
        good({ sku: 'R3', brand: 'Codeine Plus' }),
        good({ sku: 'OK' }),
      ].join('\n'),
    );
    expect(r).toMatchObject({ created: 1, skipped: 3 });
    expect(
      r.errors.every((e) => e.field === 'name' && e.message.includes('prescription-only')),
    ).toBe(true);
    expect(JSON.stringify(r.errors)).not.toMatch(/tramadol|alprazolam|codeine/i);
    expect(inserted).toHaveLength(1);
  });

  it('marks a prescription-required row but still imports it', async () => {
    const { service, inserted } = setup();
    await run(service, [HEADER, good({ prescriptionRequired: 'yes' })].join('\n'));
    expect(inserted[0]?.prescriptionRequired).toBe(true);
  });

  it('refuses a file over 1,000 rows', async () => {
    const { service, inserted } = setup();
    const rows = Array.from({ length: PHARMACY_IMPORT_ROWS_MAX + 1 }, (_, i) =>
      good({ sku: 'S' + i }),
    );
    await expect(run(service, [HEADER, ...rows].join('\n'))).rejects.toMatchObject({ status: 400 });
    const ok = Array.from({ length: PHARMACY_IMPORT_ROWS_MAX }, (_, i) => good({ sku: 'S' + i }));
    const r = await run(service, [HEADER, ...ok].join('\n'));
    expect(r.created).toBe(PHARMACY_IMPORT_ROWS_MAX);
    expect(inserted).toHaveLength(PHARMACY_IMPORT_ROWS_MAX);
  });

  it('refuses text cells that start like a formula', async () => {
    const { service, inserted } = setup();
    const r = await run(
      service,
      [
        HEADER,
        good({ sku: 'F1', name: '=HYPERLINK("http://x","y")' }),
        good({ sku: 'F2', brand: '+cmd' }),
        good({ sku: 'F3', generic: '@SUM(1)' }),
        good({ sku: 'F4', name: '-2+3' }),
        good({ sku: 'F5', name: 'Fine - with dash' }),
      ].join('\n'),
    );
    expect(r).toMatchObject({ created: 1, skipped: 4 });
    expect(r.errors.map((e) => e.field)).toEqual(['name', 'brand', 'generic', 'name']);
    expect(inserted[0]?.sku).toBe('F5');
  });

  it('reads quoted commas and line breaks, a BOM and CRLF', async () => {
    const { service, inserted } = setup();
    const text =
      '﻿' + HEADER + '\r\n' + good({ name: 'Cough "Soft", 100 ml\nsyrup', form: 'syrup' }) + '\r\n';
    const r = await run(service, text);
    expect(r.created).toBe(1);
    expect(inserted[0]?.name).toBe('Cough "Soft", 100 ml\nsyrup');
  });

  it('ignores empty lines and rejects an empty, binary or too-long-cell file', async () => {
    const { service } = setup();
    const r = await run(service, [HEADER, '', good(), ',,,,', ''].join('\n'));
    expect(r.total).toBe(1);
    await expect(run(service, '')).rejects.toMatchObject({ status: 400 });
    await expect(run(service, Buffer.from([0x50, 0x4b, 0x00, 0x03]))).rejects.toMatchObject({
      status: 400,
    });
    await expect(run(service, HEADER + '\n"unclosed')).rejects.toMatchObject({ status: 400 });
    const long = await run(service, [HEADER, good({ name: 'x'.repeat(600) })].join('\n'));
    expect(long.errors[0]?.message).toContain('too long');
  });

  it('refuses a non-member with 403 and a staff member needs the products permission', async () => {
    const outsider = setup({ member: false });
    await expect(run(outsider.service, HEADER)).rejects.toMatchObject({ status: 403 });
    await expect(outsider.service.template(accountId, unitId)).rejects.toMatchObject({
      status: 403,
    });
    const staff = setup({ ws: { role: 'staff', permissions: ['orders'] } });
    await expect(run(staff.service, HEADER)).rejects.toMatchObject({ status: 403 });
    await expect(staff.service.template(accountId, unitId)).rejects.toMatchObject({ status: 403 });
    const pharmacist = setup({ ws: { role: 'staff', permissions: ['products'] } });
    await expect(pharmacist.service.template(accountId, unitId)).resolves.toContain(HEADER);
  });
});

describe('CSV helpers', () => {
  it('writes the template with the shared header, a BOM, and a row that reads back', () => {
    const text = importTemplateCsv();
    expect(text.startsWith('﻿' + HEADER)).toBe(true);
    const rows = parseCsv(text);
    expect(rows[0]).toEqual([...PHARMACY_IMPORT_COLUMNS]);
    expect(rows[1]).toHaveLength(PHARMACY_IMPORT_COLUMNS.length);
  });

  it('makes exported text safe from formulas and quotes cells', () => {
    expect(neutraliseFormula('=1+1')).toBe("'=1+1");
    expect(neutraliseFormula('Vitamin')).toBe('Vitamin');
    expect(toCsv([['a,b', '+x', 5]])).toBe('"a,b",\'+x,5\r\n');
    expect(parseCsv('a,"b ""q""",c\n1,2,3')).toEqual([
      ['a', 'b "q"', 'c'],
      ['1', '2', '3'],
    ]);
  });
});
