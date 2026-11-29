import {
  CreatePharmacyProductRequestSchema,
  PHARMACY_IMPORT_COLUMNS,
  PHARMACY_IMPORT_FILE_MAX_BYTES,
  PHARMACY_IMPORT_ROWS_MAX,
  type PharmacyImportResult,
  type PharmacyImportRowError,
  type UpdatePharmacyProductRequest,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { UploadedBlob } from '../common/http/upload';
import { Account } from '../console-auth/account.schema';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { CsvError, parseCsv, startsLikeFormula, toCsv } from './pharmacy-csv';
import { PharmacyProductsService } from './pharmacy-products.service';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';
import { PharmacyStockService } from './pharmacy-stock.service';
import { PharmacyCategory, PharmacyProduct } from './pharmacy.schema';
import { isRestrictedDrug, RESTRICTED_DRUG_MESSAGE } from './restricted-drugs';

type Column = (typeof PHARMACY_IMPORT_COLUMNS)[number];

/** Cells that are text, not numbers: a formula start in one of these is refused. */
const TEXT_COLUMNS: readonly Column[] = [
  'sku',
  'name',
  'brand',
  'generic',
  'strength',
  'packSize',
  'category',
  'hsn',
];
const CELL_MAX_CHARS = 500;

/** The schema paths are named after the product; the file's columns are named after the template. */
const COLUMN_OF_PATH: Record<string, Column> = {
  mrpPaise: 'mrp',
  pricePaise: 'price',
  categoryId: 'category',
};

const validation = (message: string, issues: { path: string; message: string }[] = []) =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message, { issues });

const RUPEES = /^\d+(\.\d{1,2})?$/;
const WHOLE = /^\d+$/;

/** The template people download: the header and one example row, prices in rupees. */
export function importTemplateCsv(): string {
  const example: Record<Column, string | number> = {
    sku: 'VITC-500',
    name: 'Vitamin C 500 mg chewable',
    brand: 'Sample Brand',
    generic: '',
    strength: '500 mg',
    form: 'tablet',
    packSize: 'Strip of 15',
    category: 'Vitamins',
    mrp: '120.00',
    price: '99.50',
    gstPercent: 12,
    hsn: '30049011',
    prescriptionRequired: 'false',
    stock: 40,
    lowStockAt: 5,
  };
  return (
    '﻿' + toCsv([[...PHARMACY_IMPORT_COLUMNS], PHARMACY_IMPORT_COLUMNS.map((c) => example[c])])
  );
}

/**
 * Product import from a CSV file (PH-17). Valid rows are saved and invalid rows are skipped with a
 * reason; the file is refused whole only when it is not a CSV, is too big or long, or its header is
 * wrong. A row with a SKU that the shop already has updates that product's details but never its
 * stock count; a new row's stock is written as an `import` movement. Rows without a SKU are always
 * new. A repeated SKU inside the file is skipped. Text cells that start like a spreadsheet formula
 * (`=`, `+`, `-`, `@`) are refused. Row contents are never logged.
 */
@Injectable()
export class PharmacyImportService {
  constructor(
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyCategory.name) private readonly categories: Model<PharmacyCategory>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly productsService: PharmacyProductsService,
    private readonly stock: PharmacyStockService,
    private readonly workspaces: WorkspacesService,
  ) {}

  async template(accountId: string, unitId: string): Promise<string> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.importRead);
    return importTemplateCsv();
  }

  async import(
    accountId: string,
    unitId: string,
    file: UploadedBlob,
  ): Promise<PharmacyImportResult> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.importWrite);
    const records = this.read(file);
    const header = records[0]!.map((h) => h.trim());
    this.checkHeader(header);
    const at = new Map(header.map((h, i) => [h, i] as const));

    // Empty lines are ignored; the others are the rows (their number is their place in the file).
    const rows = records
      .map((cells, i) => ({ line: i + 1, cells }))
      .slice(1)
      .filter((r) => r.cells.some((c) => c.trim() !== ''));
    if (rows.length > PHARMACY_IMPORT_ROWS_MAX) {
      throw validation(`A file can have up to ${PHARMACY_IMPORT_ROWS_MAX} rows.`, [
        { path: 'file', message: `${rows.length} rows` },
      ]);
    }

    const uid = new Types.ObjectId(unitId);
    const [categoryRows, account] = await Promise.all([
      this.categories.find({ unitId: uid }).exec(),
      this.accounts.findById(accountId).select('name').exec(),
    ]);
    const categoryIds = new Map<string, string>();
    for (const c of categoryRows) {
      categoryIds.set(c.name.trim().toLowerCase(), c._id.toHexString());
      categoryIds.set(c.slug.toLowerCase(), c._id.toHexString());
    }
    const skus = rows.flatMap((r) => {
      const sku = (r.cells[at.get('sku') ?? -1] ?? '').trim();
      return sku ? [sku] : [];
    });
    const existing = new Map(
      (
        await this.products
          .find({ unitId: uid, sku: { $in: skus } })
          .select('_id sku')
          .exec()
      ).flatMap((p) => (p.sku ? [[p.sku, p._id.toHexString()] as const] : [])),
    );

    const errors: PharmacyImportRowError[] = [];
    const seen = new Map<string, number>();
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const { line, cells } of rows) {
      const cell = (c: Column): string => (cells[at.get(c) ?? -1] ?? '').trim();
      const problems: { field: string | null; message: string }[] = [];
      const fail = (field: string | null, message: string) => problems.push({ field, message });

      for (const c of PHARMACY_IMPORT_COLUMNS) {
        if (cell(c).length > CELL_MAX_CHARS) fail(c, 'This cell is too long.');
      }
      for (const c of TEXT_COLUMNS) {
        if (startsLikeFormula(cell(c))) {
          fail(
            c,
            'Text must not start with =, +, - or @ (a spreadsheet could run it as a formula).',
          );
        }
      }
      const sku = cell('sku');
      if (sku) {
        const first = seen.get(sku);
        if (first !== undefined)
          fail('sku', `This SKU is repeated; it first appears on row ${first}.`);
        else seen.set(sku, line);
      }

      const mrp = cell('mrp');
      const price = cell('price');
      if (!RUPEES.test(mrp)) fail('mrp', 'Enter the MRP in rupees, like 120 or 120.50.');
      if (!RUPEES.test(price)) fail('price', 'Enter the price in rupees, like 99 or 99.50.');
      const stockText = cell('stock');
      if (stockText !== '' && !WHOLE.test(stockText)) fail('stock', 'Enter a whole number.');
      const lowText = cell('lowStockAt');
      if (lowText !== '' && !WHOLE.test(lowText)) fail('lowStockAt', 'Enter a whole number.');
      const gstText = cell('gstPercent');
      if (gstText !== '' && !WHOLE.test(gstText)) fail('gstPercent', 'Use 0, 5, 12, 18 or 28.');
      const rxText = cell('prescriptionRequired').toLowerCase();
      if (rxText !== '' && !['true', 'false', 'yes', 'no', '1', '0'].includes(rxText)) {
        fail('prescriptionRequired', 'Use true or false.');
      }
      const categoryText = cell('category');
      const categoryId = categoryText ? categoryIds.get(categoryText.toLowerCase()) : undefined;
      if (categoryText && !categoryId)
        fail('category', 'This category is not one of your categories.');

      let parsedData: ReturnType<typeof CreatePharmacyProductRequestSchema.parse> | undefined;
      if (problems.length === 0) {
        const parsed = CreatePharmacyProductRequestSchema.safeParse({
          sku: sku || null,
          name: cell('name'),
          brand: cell('brand') || null,
          generic: cell('generic') || null,
          strength: cell('strength') || null,
          form: cell('form').toLowerCase(),
          packSize: cell('packSize') || null,
          categoryId: categoryId ?? null,
          mrpPaise: Math.round(Number(mrp) * 100),
          pricePaise: Math.round(Number(price) * 100),
          ...(gstText === '' ? {} : { gstPercent: Number(gstText) }),
          hsn: cell('hsn') || null,
          prescriptionRequired: ['true', 'yes', '1'].includes(rxText),
          stock: stockText === '' ? 0 : Number(stockText),
          ...(lowText === '' ? {} : { lowStockAt: Number(lowText) }),
        });
        if (parsed.success) parsedData = parsed.data;
        else {
          const done = new Set<string>();
          for (const issue of parsed.error.issues) {
            const path = String(issue.path[0] ?? '');
            const field = COLUMN_OF_PATH[path] ?? path;
            if (done.has(field)) continue;
            done.add(field);
            fail(field || null, issue.message);
          }
        }
      }
      if (parsedData && isRestrictedDrug(parsedData)) fail('name', RESTRICTED_DRUG_MESSAGE);

      if (problems.length === 0 && parsedData) {
        try {
          const existingId = parsedData.sku ? existing.get(parsedData.sku) : undefined;
          if (existingId) {
            // Details change; the stock count of a product the shop already has stays as it is.
            const update: UpdatePharmacyProductRequest = {
              name: parsedData.name,
              form: parsedData.form,
              mrpPaise: parsedData.mrpPaise,
              pricePaise: parsedData.pricePaise,
              categoryId: parsedData.categoryId ?? null,
              brand: parsedData.brand ?? null,
              generic: parsedData.generic ?? null,
              strength: parsedData.strength ?? null,
              packSize: parsedData.packSize ?? null,
              hsn: parsedData.hsn ?? null,
              gstPercent: parsedData.gstPercent,
              prescriptionRequired: parsedData.prescriptionRequired,
              lowStockAt: parsedData.lowStockAt,
            };
            await this.productsService.applyUpdate(unitId, existingId, update);
            updated += 1;
          } else {
            const { stock, ...rest } = parsedData;
            const product = await this.productsService.insert(accountId, unitId, {
              ...rest,
              stock: 0,
            });
            if (stock > 0) {
              await this.stock.adjustStock({
                unitId,
                productId: product.id,
                delta: stock,
                reason: 'import',
                note: 'CSV import',
                actor: { accountId, name: account?.name ?? null },
              });
            }
            created += 1;
          }
          continue;
        } catch (e) {
          if (!(e instanceof AppException)) throw e;
          const first = (
            e.details?.['issues'] as { path: string; message: string }[] | undefined
          )?.[0];
          fail(
            first ? (COLUMN_OF_PATH[first.path] ?? first.path) : null,
            first?.message ?? e.message,
          );
        }
      }
      skipped += 1;
      for (const p of problems) errors.push({ row: line, field: p.field, message: p.message });
    }
    return { total: rows.length, created, updated, skipped, errors };
  }

  /** The file as rows of cells, or a 400 when it is not a CSV, is too big, or is empty. */
  private read(file: UploadedBlob): string[][] {
    if (
      file.size > PHARMACY_IMPORT_FILE_MAX_BYTES ||
      file.buffer.length > PHARMACY_IMPORT_FILE_MAX_BYTES
    ) {
      throw validation('The file must be 2 MB or smaller.', [{ path: 'file', message: 'Too big' }]);
    }
    const text = file.buffer.toString('utf8');
    if (text.includes('\u0000')) {
      throw validation('This does not look like a CSV file.', [
        { path: 'file', message: 'Not a CSV' },
      ]);
    }
    let records: string[][];
    try {
      records = parseCsv(text);
    } catch (e) {
      if (e instanceof CsvError) {
        throw validation('This CSV file is not valid: ' + e.message + '.', [
          { path: 'file', message: e.message },
        ]);
      }
      throw e;
    }
    if (records.length === 0 || records[0]!.every((c) => c.trim() === '')) {
      throw validation('The file is empty. Start from the template.', [
        { path: 'file', message: 'Empty' },
      ]);
    }
    return records;
  }

  private checkHeader(header: string[]): void {
    const expected: readonly string[] = PHARMACY_IMPORT_COLUMNS;
    const missing = expected.filter((c) => !header.includes(c));
    const unknown = header.filter((h) => !expected.includes(h));
    const repeated = header.filter((h, i) => header.indexOf(h) !== i);
    if (missing.length > 0 || unknown.length > 0 || repeated.length > 0) {
      throw validation(
        'The first row must be the template header. Download the template and use it.',
        [
          ...missing.map((c) => ({ path: 'header', message: `Missing column ${c}` })),
          ...unknown.map((c) => ({ path: 'header', message: `Unknown column ${c.slice(0, 40)}` })),
          ...repeated.map((c) => ({
            path: 'header',
            message: `Repeated column ${c.slice(0, 40)}`,
          })),
        ],
      );
    }
  }
}
