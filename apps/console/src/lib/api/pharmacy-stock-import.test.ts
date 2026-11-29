import { ApiError } from '@doqto/api-client';
import {
  PHARMACY_IMPORT_COLUMNS,
  PHARMACY_IMPORT_ROWS_MAX,
  PHARMACY_STOCK_REASONS,
  PharmacyImportResultSchema,
  PharmacyStockMovementPageSchema,
} from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import {
  buildTemplateCsv,
  checkImportFile,
  parseCsv,
  previewImport,
} from './pharmacy-import-logic';
import { createMockPharmacyShop } from './pharmacy-products';
import { NO_FILTERS } from './pharmacy-products-logic';
import { STOCK_REASON_CHOICES, buildAdjustment, reasonDirection } from './pharmacy-stock-logic';

const unit = 'a'.repeat(24);
const HEADER = PHARMACY_IMPORT_COLUMNS.join(',');
const csvFile = (text: string) => new File([text], 'products.csv', { type: 'text/csv' });
const line = (o: Partial<Record<(typeof PHARMACY_IMPORT_COLUMNS)[number], string>>) =>
  PHARMACY_IMPORT_COLUMNS.map((c) => o[c] ?? '').join(',');

describe('stock reasons and the change', () => {
  it('offers only the manual reasons, never the ones the server writes', () => {
    expect([...STOCK_REASON_CHOICES]).toEqual([...PHARMACY_STOCK_REASONS]);
    for (const serverOnly of ['order_placed', 'order_cancelled', 'import']) {
      expect(STOCK_REASON_CHOICES).not.toContain(serverOnly);
    }
  });
  it('knows which way each reason moves stock', () => {
    expect(reasonDirection('received')).toBe('add');
    expect(reasonDirection('damaged')).toBe('remove');
    expect(reasonDirection('expired')).toBe('remove');
    expect(reasonDirection('correction')).toBe('either');
  });
  it('builds the signed change and the new count', () => {
    const base = { note: '', direction: 'add' as const, current: 10 };
    expect(buildAdjustment({ ...base, reason: 'received', quantity: '5' })).toMatchObject({
      ok: true,
      next: 15,
      request: { delta: 5, reason: 'received' },
    });
    expect(buildAdjustment({ ...base, reason: 'damaged', quantity: '3' })).toMatchObject({
      ok: true,
      next: 7,
      request: { delta: -3 },
    });
    expect(
      buildAdjustment({ ...base, reason: 'correction', direction: 'remove', quantity: '2' }),
    ).toMatchObject({ ok: true, next: 8, request: { delta: -2 } });
  });
  it('refuses 0, text, fractions, too many, and going below 0', () => {
    const base = { note: '', direction: 'add' as const, current: 4, reason: 'expired' as const };
    for (const bad of ['', '0', 'x', '1.5', '-2']) {
      expect(buildAdjustment({ ...base, quantity: bad })).toEqual({
        ok: false,
        problem: 'qtyInvalid',
      });
    }
    expect(buildAdjustment({ ...base, quantity: '100001' })).toEqual({
      ok: false,
      problem: 'qtyTooBig',
    });
    expect(buildAdjustment({ ...base, quantity: '5' })).toEqual({
      ok: false,
      problem: 'belowZero',
    });
    expect(buildAdjustment({ ...base, quantity: '4' })).toMatchObject({ ok: true, next: 0 });
  });
});

describe('CSV reading', () => {
  it('handles quotes, commas and line breaks inside quotes, a BOM and blank lines', () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n"two\nlines",z\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', 'z'],
    ]);
  });
  it('makes a template with the contract header and one example row that is valid', () => {
    const text = buildTemplateCsv();
    expect(text.split('\n')[0]).toBe(HEADER);
    const preview = previewImport(text);
    expect(preview.fileProblem).toBeNull();
    expect(preview.validCount).toBe(1);
  });
  it('checks the file name and size', () => {
    expect(checkImportFile({ name: 'a.csv', size: 10 })).toBeNull();
    expect(checkImportFile({ name: 'a.xlsx', size: 10 })).toBe('type');
    expect(checkImportFile({ name: 'a.csv', size: 3 * 1024 * 1024 })).toBe('size');
  });
  it('reports empty files, a wrong header, no rows and too many rows', () => {
    expect(previewImport('').fileProblem).toBe('empty');
    const bad = previewImport('name,mrp\nA,5');
    expect(bad.fileProblem).toBe('header');
    expect(bad.missingColumns).toContain('sku');
    expect(previewImport(HEADER + '\n').fileProblem).toBe('noRows');
    const many =
      HEADER +
      '\n' +
      Array(PHARMACY_IMPORT_ROWS_MAX + 1)
        .fill('x')
        .join('\n');
    expect(previewImport(many).fileProblem).toBe('tooManyRows');
  });
  it('finds the problem in each row and converts rupees to paise', () => {
    const text = [
      HEADER,
      line({ sku: 'A1', name: 'Good one', mrp: '30', price: '27.5', form: 'tablet' }),
      line({ sku: 'A2', name: 'x', mrp: '30', price: '27' }),
      line({ sku: 'A3', name: 'Dear one', mrp: '30', price: '31' }),
      line({ sku: 'A4', name: 'Odd GST', mrp: '30', price: '20', gstPercent: '7' }),
    ].join('\n');
    const preview = previewImport(text);
    expect(preview.validCount).toBe(1);
    expect(preview.invalidCount).toBe(3);
    expect(preview.rows[0]!.product).toMatchObject({ mrpPaise: 3000, pricePaise: 2750, stock: 0 });
    expect(preview.rows[1]!.problems.map((p) => p.code)).toEqual(['name']);
    expect(preview.rows[2]!.problems.map((p) => p.code)).toEqual(['priceAboveMrp']);
    expect(preview.rows[3]!.problems.map((p) => p.code)).toEqual(['gst']);
    expect(preview.rows[3]!.row).toBe(5);
  });
});

describe('the mock stock client', () => {
  const make = () => createMockPharmacyShop({ delayMs: 0 });
  const firstProduct = async (shop: ReturnType<typeof make>) =>
    (await shop.products.list(unit, NO_FILTERS)).items[0]!;

  it('adjusts stock, writes a movement, and the product list shows the new count', async () => {
    const shop = make();
    const p = await firstProduct(shop);
    const res = await shop.stock.adjust(unit, p.id, { delta: -20, reason: 'damaged' });
    expect(res.product.stock).toBe(p.stock - 20);
    expect(res.movement).toMatchObject({ delta: -20, stockAfter: p.stock - 20, reason: 'damaged' });
    expect((await firstProduct(shop)).stock).toBe(p.stock - 20);
    const page = await shop.stock.movements(unit, p.id);
    expect(PharmacyStockMovementPageSchema.safeParse(page).success).toBe(true);
    expect(page.items[0]!.reason).toBe('damaged');
  });
  it('never lets stock go below 0: CONFLICT with the current count', async () => {
    const shop = make();
    const p = await firstProduct(shop);
    const attempt = shop.stock.adjust(unit, p.id, { delta: -(p.stock + 1), reason: 'correction' });
    await expect(attempt).rejects.toBeInstanceOf(ApiError);
    await expect(attempt).rejects.toMatchObject({ code: 'CONFLICT', details: { stock: p.stock } });
    expect((await firstProduct(shop)).stock).toBe(p.stock);
  });
  it('refuses a change the contract does not allow', async () => {
    const shop = make();
    const p = await firstProduct(shop);
    await expect(
      shop.stock.adjust(unit, p.id, { delta: 5, reason: 'damaged' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('pages the history, newest first', async () => {
    const shop = make();
    const p = await firstProduct(shop);
    for (let i = 0; i < 12; i++) {
      await shop.stock.adjust(unit, p.id, { delta: 1, reason: 'received' });
    }
    const first = await shop.stock.movements(unit, p.id);
    expect(first.items).toHaveLength(10);
    expect(first.nextCursor).not.toBeNull();
    const second = await shop.stock.movements(unit, p.id, first.nextCursor);
    expect(second.items).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
  });
});

describe('the mock import', () => {
  const make = () => createMockPharmacyShop({ delayMs: 0, empty: true });
  const text = [
    HEADER,
    line({
      sku: 'A1',
      name: 'First item',
      mrp: '30',
      price: '27',
      stock: '10',
      category: 'Vitamins',
    }),
    line({ sku: 'A2', name: 'Second item', mrp: '50', price: '45', stock: '4' }),
    line({ sku: 'A3', name: 'Bad price', mrp: '10', price: '20' }),
  ].join('\n');

  it('saves valid rows, skips bad ones with the row number, and returns what the contract says', async () => {
    const shop = make();
    const result = await shop.stock.importCsv(unit, csvFile(text));
    expect(PharmacyImportResultSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ total: 3, created: 2, updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatchObject({ row: 4, field: 'price' });
    const list = await shop.products.list(unit, NO_FILTERS);
    expect(list.total).toBe(2);
    expect(list.items.find((p) => p.sku === 'A1')).toMatchObject({
      categoryName: 'Vitamins',
      mrpPaise: 3000,
      stock: 10,
    });
  });
  it('updates by SKU on a second import and does not duplicate', async () => {
    const shop = make();
    await shop.stock.importCsv(unit, csvFile(text));
    const again = text.replace('First item', 'First item renamed').replace('stock,', 'stock,');
    const result = await shop.stock.importCsv(unit, csvFile(again));
    expect(result).toMatchObject({ created: 0, updated: 2, skipped: 1 });
    const list = await shop.products.list(unit, NO_FILTERS);
    expect(list.total).toBe(2);
    expect(list.items.some((p) => p.name === 'First item renamed')).toBe(true);
  });
  it('rejects a file with the wrong header', async () => {
    await expect(make().stock.importCsv(unit, csvFile('a,b\n1,2'))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
