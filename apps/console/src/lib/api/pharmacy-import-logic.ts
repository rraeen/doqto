import {
  PHARMACY_GST_PERCENTS,
  PHARMACY_HSN_REGEX,
  PHARMACY_IMPORT_COLUMNS,
  PHARMACY_IMPORT_FILE_MAX_BYTES,
  PHARMACY_IMPORT_ROWS_MAX,
  PHARMACY_PRODUCT_FORMS,
  PHARMACY_PRODUCT_PRICE_MAX_PAISE,
  PHARMACY_STOCK_MAX,
  type PharmacyProductForm,
} from '@doqto/shared';
import { rupeesToPaise } from './pharmacy-products-logic';

/** Reading, checking and previewing a product CSV (PH-21). Prices in the file are in rupees. */

export type ImportColumn = (typeof PHARMACY_IMPORT_COLUMNS)[number];

/** A CSV file with the header and one example row, so shops see the format. Prices in rupees. */
export function buildTemplateCsv(): string {
  const example: Record<ImportColumn, string> = {
    sku: 'PARA500',
    name: 'Paracetamol 500 mg',
    brand: 'Calpol',
    generic: 'Paracetamol',
    strength: '500 mg',
    form: 'tablet',
    packSize: 'Strip of 15',
    category: 'Pain relief',
    mrp: '30',
    price: '27.50',
    gstPercent: '12',
    hsn: '30049099',
    prescriptionRequired: 'false',
    stock: '100',
    lowStockAt: '10',
  };
  return (
    PHARMACY_IMPORT_COLUMNS.join(',') +
    '\n' +
    PHARMACY_IMPORT_COLUMNS.map((c) => csvCell(example[c])).join(',') +
    '\n'
  );
}

const csvCell = (value: string): string =>
  /[",\n\r]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

/** Splits CSV text into rows of cells. Handles quotes, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(input: string): string[][] {
  // A leading byte-order mark (Excel adds one) is not part of the first cell.
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Blank lines carry no product.
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type RowProblemCode =
  | 'name'
  | 'sku'
  | 'form'
  | 'mrp'
  | 'price'
  | 'priceAboveMrp'
  | 'gst'
  | 'hsn'
  | 'rx'
  | 'stock'
  | 'lowStock'
  | 'tooManyCells';

export interface RowProblem {
  field: ImportColumn | null;
  code: RowProblemCode;
}

/** A row that passed the checks, in the units the API uses. */
export interface ImportProduct {
  sku: string | null;
  name: string;
  brand: string | null;
  generic: string | null;
  strength: string | null;
  form: PharmacyProductForm;
  packSize: string | null;
  category: string | null;
  mrpPaise: number;
  pricePaise: number;
  gstPercent: number;
  hsn: string | null;
  prescriptionRequired: boolean;
  stock: number;
  lowStockAt: number;
}

export interface PreviewRow {
  /** The line in the file; the header is line 1. */
  row: number;
  values: Record<ImportColumn, string>;
  problems: RowProblem[];
  product: ImportProduct | null;
}

export type ImportFileProblem = 'empty' | 'header' | 'tooManyRows' | 'noRows';

export interface ImportPreview {
  fileProblem: ImportFileProblem | null;
  /** Columns the header lacks (the header can have extra columns and any order). */
  missingColumns: string[];
  rows: PreviewRow[];
  validCount: number;
  invalidCount: number;
}

const BOOL_TRUE = ['true', 'yes', 'y', '1'];
const BOOL_FALSE = ['false', 'no', 'n', '0', ''];
const orNull = (s: string): string | null => (s.trim() === '' ? null : s.trim());
const wholeNumber = (s: string): number | null =>
  /^\d+$/.test(s.trim()) ? Number(s.trim()) : null;

/** Checks one row the way the API will. Blank GST means 12, blank form means other, blank low-stock alert means 5. */
export function checkRow(values: Record<ImportColumn, string>): {
  problems: RowProblem[];
  product: ImportProduct | null;
} {
  const problems: RowProblem[] = [];
  const add = (field: ImportColumn, code: RowProblemCode) => problems.push({ field, code });

  const name = values.name.trim();
  if (name.length < 2 || name.length > 160) add('name', 'name');
  const sku = orNull(values.sku);
  if (sku !== null && !/^[A-Za-z0-9._-]{1,40}$/.test(sku)) add('sku', 'sku');

  const formText = values.form.trim().toLowerCase() || 'other';
  const form = (PHARMACY_PRODUCT_FORMS as readonly string[]).includes(formText)
    ? (formText as PharmacyProductForm)
    : null;
  if (!form) add('form', 'form');

  const mrp = rupeesToPaise(values.mrp);
  const price = rupeesToPaise(values.price);
  const mrpOk = mrp !== null && mrp >= 1 && mrp <= PHARMACY_PRODUCT_PRICE_MAX_PAISE;
  const priceOk = price !== null && price >= 1 && price <= PHARMACY_PRODUCT_PRICE_MAX_PAISE;
  if (!mrpOk) add('mrp', 'mrp');
  if (!priceOk) add('price', 'price');
  else if (mrpOk && price! > mrp!) add('price', 'priceAboveMrp');

  const gst = values.gstPercent.trim() === '' ? 12 : Number(values.gstPercent.trim());
  if (!(PHARMACY_GST_PERCENTS as readonly number[]).includes(gst)) add('gstPercent', 'gst');

  const hsn = orNull(values.hsn);
  if (hsn !== null && !PHARMACY_HSN_REGEX.test(hsn)) add('hsn', 'hsn');

  const rxText = values.prescriptionRequired.trim().toLowerCase();
  if (!BOOL_TRUE.includes(rxText) && !BOOL_FALSE.includes(rxText)) {
    add('prescriptionRequired', 'rx');
  }

  const stock = values.stock.trim() === '' ? 0 : wholeNumber(values.stock);
  if (stock === null || stock > PHARMACY_STOCK_MAX) add('stock', 'stock');
  const low = values.lowStockAt.trim() === '' ? 5 : wholeNumber(values.lowStockAt);
  if (low === null || low > PHARMACY_STOCK_MAX) add('lowStockAt', 'lowStock');

  if (problems.length > 0) return { problems, product: null };
  return {
    problems,
    product: {
      sku,
      name,
      brand: orNull(values.brand),
      generic: orNull(values.generic),
      strength: orNull(values.strength),
      form: form!,
      packSize: orNull(values.packSize),
      category: orNull(values.category),
      mrpPaise: mrp!,
      pricePaise: price!,
      gstPercent: gst,
      hsn,
      prescriptionRequired: BOOL_TRUE.includes(rxText),
      stock: stock!,
      lowStockAt: low!,
    },
  };
}

/** Reads CSV text into a preview: header check, row limit and a verdict per row. */
export function previewImport(text: string): ImportPreview {
  const table = parseCsv(text);
  const empty = (fileProblem: ImportFileProblem, missing: string[] = []): ImportPreview => ({
    fileProblem,
    missingColumns: missing,
    rows: [],
    validCount: 0,
    invalidCount: 0,
  });
  if (table.length === 0) return empty('empty');

  const header = table[0]!.map((h) => h.trim());
  const missing = PHARMACY_IMPORT_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) return empty('header', missing);

  const body = table.slice(1);
  if (body.length === 0) return empty('noRows');
  if (body.length > PHARMACY_IMPORT_ROWS_MAX) return empty('tooManyRows');

  // Line numbers count blank lines too, but parseCsv drops them; good enough for a preview, the
  // server's own numbers are the ones shown after the import.
  const rows: PreviewRow[] = body.map((cells, i) => {
    const values = Object.fromEntries(
      PHARMACY_IMPORT_COLUMNS.map((c) => [c, cells[header.indexOf(c)] ?? '']),
    ) as Record<ImportColumn, string>;
    const { problems, product } = checkRow(values);
    return { row: i + 2, values, problems, product };
  });
  const validCount = rows.filter((r) => r.product).length;
  return {
    fileProblem: null,
    missingColumns: [],
    rows,
    validCount,
    invalidCount: rows.length - validCount,
  };
}

export type FileProblem = 'type' | 'size';

/** Cheap checks on the chosen file before reading it. */
export function checkImportFile(file: { name: string; size: number }): FileProblem | null {
  if (!/\.csv$/i.test(file.name)) return 'type';
  if (file.size > PHARMACY_IMPORT_FILE_MAX_BYTES) return 'size';
  return null;
}

/** Reads a File as text (works where `File.text()` is missing, like older test browsers). */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
