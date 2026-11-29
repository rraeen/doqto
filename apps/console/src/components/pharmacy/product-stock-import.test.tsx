import { PHARMACY_IMPORT_COLUMNS } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockPharmacyShop } from '@/lib/api/pharmacy-products';
import { NO_FILTERS } from '@/lib/api/pharmacy-products-logic';
import { ProductImportWizard } from './product-import-wizard';
import { ProductStockDialog } from './product-stock-dialog';
import { productMessages } from './product-messages';

vi.mock('@/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));

const unit = 'a'.repeat(24);

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe('messages', () => {
  it('Hindi has every English key and keeps the placeholders', () => {
    const en = productMessages.en as Record<string, string>;
    const hi = productMessages.hi as Record<string, string>;
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en)) expect(ph(hi[key]!)).toEqual(ph(en[key]!));
  });
});

describe('stock dialog', () => {
  async function open() {
    const shop = createMockPharmacyShop({ delayMs: 0 });
    const product = (await shop.products.list(unit, NO_FILTERS)).items[0]!;
    const onChanged = vi.fn();
    wrap(
      <ProductStockDialog
        unitId={unit}
        product={product}
        client={shop.stock}
        onClose={() => {}}
        onChanged={onChanged}
      />,
    );
    return { shop, product, onChanged };
  }

  it('offers only the manual reasons and shows the history', async () => {
    const { product } = await open();
    expect(await screen.findByText(`In stock now: ${product.stock}`)).toBeTruthy();
    const select = screen.getByLabelText('Reason') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'Received',
      'Damaged',
      'Expired',
      'Correction',
    ]);
    expect(await screen.findByText(`now ${product.stock}`)).toBeTruthy();
  });

  it('takes stock out for a damaged reason and shows the new count and a history row', async () => {
    const { product, onChanged } = await open();
    await screen.findByText(`In stock now: ${product.stock}`);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    fireEvent.change(screen.getByLabelText('How many'), { target: { value: '5' } });
    expect(screen.getByText(`New stock will be ${product.stock - 5}`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Update stock' }));
    expect(await screen.findByText(`In stock now: ${product.stock - 5}`)).toBeTruthy();
    expect(onChanged).toHaveBeenCalledWith('Stock updated.');
    expect(await screen.findByText('-5')).toBeTruthy();
  });

  it('will not take more than is there', async () => {
    const { product } = await open();
    await screen.findByText(`In stock now: ${product.stock}`);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'expired' } });
    fireEvent.change(screen.getByLabelText('How many'), {
      target: { value: String(product.stock + 1) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update stock' }));
    expect(await screen.findByText('Stock cannot go below 0.')).toBeTruthy();
    expect(screen.getByText(`In stock now: ${product.stock}`)).toBeTruthy();
  });

  it('shows the real count when the server says someone else changed it', async () => {
    const { shop, product } = await open();
    await screen.findByText(`In stock now: ${product.stock}`);
    // Someone else takes most of it out after the dialog loaded.
    await shop.stock.adjust(unit, product.id, { delta: -(product.stock - 2), reason: 'damaged' });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'expired' } });
    fireEvent.change(screen.getByLabelText('How many'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update stock' }));
    expect(await screen.findByText('Only 2 in stock now. Stock cannot go below 0.')).toBeTruthy();
  });
});

describe('import wizard', () => {
  const header = PHARMACY_IMPORT_COLUMNS.join(',');
  const row = (sku: string, name: string, mrp: string, price: string) =>
    PHARMACY_IMPORT_COLUMNS.map(
      (c) =>
        ({ sku, name, mrp, price, stock: '3' })[c as 'sku' | 'name' | 'mrp' | 'price' | 'stock'] ??
        '',
    ).join(',');

  function setup() {
    const shop = createMockPharmacyShop({ delayMs: 0, empty: true });
    const onDone = vi.fn();
    wrap(
      <ProductImportWizard unitId={unit} client={shop.stock} onClose={() => {}} onDone={onDone} />,
    );
    return { shop, onDone };
  }
  const choose = (text: string, name = 'p.csv') =>
    fireEvent.change(screen.getByLabelText('CSV file'), {
      target: { files: [new File([text], name, { type: 'text/csv' })] },
    });

  it('rejects a file that is not a CSV', async () => {
    setup();
    choose('x', 'p.xlsx');
    expect(await screen.findByText('Choose a .csv file.')).toBeTruthy();
  });

  it('names the missing columns when the header is wrong', async () => {
    setup();
    choose('name,mrp\nA,5');
    expect(await screen.findByText(/The header is missing these columns: sku/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Import \d+ products$/ })).toBeNull();
  });

  it('previews, lists the row problems, imports the valid rows and shows the result', async () => {
    const { shop, onDone } = setup();
    choose(
      [header, row('A1', 'Good item', '30', '27'), row('A2', 'Dear item', '10', '20')].join('\n'),
    );
    expect(await screen.findByText('2 rows: 1 ready, 1 with problems.')).toBeTruthy();
    expect(
      screen.getByText(/Row 3 \(price\): The selling price cannot be more than the MRP/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 products' }));
    expect(await screen.findByText('1 added, 0 updated, 1 skipped.')).toBeTruthy();
    expect(onDone).toHaveBeenCalledWith('Import finished.');
    await waitFor(async () => expect((await shop.products.list(unit, NO_FILTERS)).total).toBe(1));
    const done = screen.getByRole('status');
    expect(within(done).getByRole('button', { name: 'Import another file' })).toBeTruthy();
  });

  it('shows a clear error when the import fails and keeps the file', async () => {
    const { shop } = setup();
    shop.stock.importCsv = vi.fn().mockRejectedValue(new Error('down'));
    choose([header, row('A1', 'Good item', '30', '27')].join('\n'));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 products' }));
    expect(await screen.findByText(/The import failed. Nothing was changed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 1 products' })).toBeTruthy();
  });
});
