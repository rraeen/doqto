import { ApiError } from '@doqto/api-client';
import {
  AdjustPharmacyStockRequestSchema,
  ENDPOINTS,
  PHARMACY_DEFAULT_CATEGORIES,
  PHARMACY_PRODUCT_IMAGES_MAX,
  PharmacyProductPageSchema,
  PharmacyProductSchema,
  applyPharmacyStockDelta,
  pharmacyStockFlags,
  type CreatePharmacyProductRequest,
  type PharmacyProduct,
  type PharmacyImportResult,
  type PharmacyProductPage,
  type PharmacyStockMovement,
  type UpdatePharmacyProductRequest,
} from '@doqto/shared';
import { apiRequest } from '@/lib/api';
import { previewImport, readFileText, type RowProblemCode } from './pharmacy-import-logic';
import { matchesFilters, type ProductFilters } from './pharmacy-products-logic';
import { realPharmacyStockClient, type PharmacyStockClient } from './pharmacy-stock';

const MOVEMENTS_PAGE = 10;

const IMPORT_PROBLEMS_EN: Record<RowProblemCode, string> = {
  name: 'Name must be 2 to 160 characters',
  sku: 'SKU can use letters, digits, dot, dash and underscore only',
  form: 'Unknown form',
  mrp: 'MRP must be an amount in rupees',
  price: 'Price must be an amount in rupees',
  priceAboveMrp: 'The selling price cannot be more than the MRP',
  gst: 'GST must be 0, 5, 12, 18 or 28',
  hsn: 'HSN must be 4, 6 or 8 digits',
  rx: 'prescriptionRequired must be true or false',
  stock: 'Stock must be a whole number',
  lowStock: 'lowStockAt must be a whole number',
  tooManyCells: 'Too many columns',
};
const importProblemEnglish = (code: RowProblemCode) => IMPORT_PROBLEMS_EN[code];

/** What the products screen needs from the server. Real and mock both implement it. */
export interface PharmacyProductsClient {
  list(
    unitId: string,
    query: ProductFilters & { cursor?: string | null },
  ): Promise<PharmacyProductPage>;
  create(unitId: string, body: CreatePharmacyProductRequest): Promise<PharmacyProduct>;
  update(
    unitId: string,
    productId: string,
    body: UpdatePharmacyProductRequest,
  ): Promise<PharmacyProduct>;
  addImage(unitId: string, productId: string, file: File): Promise<PharmacyProduct>;
  removeImage(unitId: string, productId: string, index: number): Promise<PharmacyProduct>;
}

export const pharmacyProductsKey = (unitId: string) =>
  ['console', 'pharmacy', 'products', unitId] as const;

const routes = ENDPOINTS.consolePharmacy;
const PAGE_SIZE = 20;

/** Talks to the real API (PH-15). */
export const realPharmacyProductsClient: PharmacyProductsClient = {
  list: (unitId, query) => {
    const params = new URLSearchParams();
    if (query.q.trim()) params.set('q', query.q.trim());
    if (query.categoryId) params.set('categoryId', query.categoryId);
    if (query.status !== 'all') params.set('status', query.status);
    if (query.stock !== 'all') params.set('stock', query.stock);
    if (query.cursor) params.set('cursor', query.cursor);
    params.set('limit', String(PAGE_SIZE));
    return apiRequest(`${routes.products(unitId)}?${params.toString()}`, {
      schema: PharmacyProductPageSchema,
    });
  },
  create: (unitId, body) =>
    apiRequest(routes.products(unitId), { method: 'POST', body, schema: PharmacyProductSchema }),
  update: (unitId, productId, body) =>
    apiRequest(routes.product(unitId, productId), {
      method: 'PATCH',
      body,
      schema: PharmacyProductSchema,
    }),
  addImage: (unitId, productId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest(routes.productImages(unitId, productId), {
      method: 'POST',
      formData,
      schema: PharmacyProductSchema,
    });
  },
  removeImage: (unitId, productId, index) =>
    apiRequest(routes.productImage(unitId, productId, index), {
      method: 'DELETE',
      schema: PharmacyProductSchema,
    }),
};

// ---- Mock ------------------------------------------------------------------------------------

const mockId = (n: number, base = 0x100) => (n + base).toString(16).padStart(24, '0');

/** Words the mock refuses, like the API's restricted-drug list (Schedule H, H1 and X, PH-15). */
const MOCK_BLOCKED = ['tramadol', 'alprazolam', 'codeine', 'diazepam'];

function blockedError(): ApiError {
  return new ApiError(400, 'VALIDATION_FAILED', 'Validation failed', {
    issues: [
      {
        path: 'name',
        message: 'This looks like a prescription-only drug that cannot be listed. Remove it.',
      },
    ],
  });
}

/** The category ids the mock products use: the same fake ids as the categories mock (1 to 8). */
const categoryId = (n: number) => n.toString(16).padStart(24, '0');

const SEED: {
  name: string;
  brand: string;
  generic: string;
  strength: string;
  form: PharmacyProduct['form'];
  pack: string;
  cat: number;
  mrp: number;
  price: number;
  stock: number;
  rx?: boolean;
  hidden?: boolean;
}[] = [
  {
    name: 'Paracetamol 500 mg',
    brand: 'Calpol',
    generic: 'Paracetamol',
    strength: '500 mg',
    form: 'tablet',
    pack: 'Strip of 15',
    cat: 1,
    mrp: 3000,
    price: 2700,
    stock: 120,
  },
  {
    name: 'Ibuprofen 400 mg',
    brand: 'Brufen',
    generic: 'Ibuprofen',
    strength: '400 mg',
    form: 'tablet',
    pack: 'Strip of 10',
    cat: 1,
    mrp: 4200,
    price: 4000,
    stock: 4,
  },
  {
    name: 'Cough syrup',
    brand: 'Benadryl',
    generic: 'Diphenhydramine',
    strength: '100 ml',
    form: 'syrup',
    pack: 'Bottle 100 ml',
    cat: 2,
    mrp: 11000,
    price: 10500,
    stock: 30,
  },
  {
    name: 'Vitamin C 500 mg',
    brand: 'Limcee',
    generic: 'Ascorbic acid',
    strength: '500 mg',
    form: 'tablet',
    pack: 'Strip of 15',
    cat: 3,
    mrp: 2500,
    price: 2300,
    stock: 0,
  },
  {
    name: 'Glucose test strips',
    brand: 'Accu-Chek',
    generic: '',
    strength: '',
    form: 'device',
    pack: 'Box of 50',
    cat: 4,
    mrp: 98000,
    price: 92000,
    stock: 12,
  },
  {
    name: 'Baby rash cream',
    brand: 'Sebamed',
    generic: 'Zinc oxide',
    strength: '',
    form: 'cream',
    pack: 'Tube 50 g',
    cat: 5,
    mrp: 32000,
    price: 29900,
    stock: 18,
  },
  {
    name: 'Digital thermometer',
    brand: 'Omron',
    generic: '',
    strength: '',
    form: 'device',
    pack: '1 piece',
    cat: 7,
    mrp: 35000,
    price: 29900,
    stock: 9,
  },
  {
    name: 'Amoxicillin 500 mg',
    brand: 'Mox',
    generic: 'Amoxicillin',
    strength: '500 mg',
    form: 'capsule',
    pack: 'Strip of 10',
    cat: 1,
    mrp: 9000,
    price: 8500,
    stock: 20,
    rx: true,
  },
  {
    name: 'Ashwagandha tablets',
    brand: 'Himalaya',
    generic: 'Ashwagandha',
    strength: '250 mg',
    form: 'tablet',
    pack: 'Bottle of 60',
    cat: 8,
    mrp: 18000,
    price: 16500,
    stock: 25,
    hidden: true,
  },
  {
    name: 'Hand sanitiser',
    brand: 'Dettol',
    generic: '',
    strength: '',
    form: 'other',
    pack: 'Bottle 200 ml',
    cat: 6,
    mrp: 9900,
    price: 9900,
    stock: 3,
  },
];

/** An in-memory shop with a few products. Resets on page reload. */
export function createMockPharmacyShop(
  options: { delayMs?: number; empty?: boolean; pageSize?: number } = {},
): { products: PharmacyProductsClient; stock: PharmacyStockClient } {
  const delay = options.delayMs ?? 150;
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const now = new Date().toISOString();
  const catNames = [...PHARMACY_DEFAULT_CATEGORIES] as string[];
  let nextId = SEED.length + 1;

  const withFlags = (p: Omit<PharmacyProduct, 'outOfStock' | 'lowStock'>): PharmacyProduct => ({
    ...p,
    ...pharmacyStockFlags(p.stock, p.lowStockAt),
  });

  let items: PharmacyProduct[] = options.empty
    ? []
    : SEED.map((s, i) =>
        withFlags({
          id: mockId(i + 1),
          sku: null,
          categoryId: categoryId(s.cat),
          categoryName: catNames[s.cat - 1] ?? null,
          name: s.name,
          brand: s.brand || null,
          generic: s.generic || null,
          strength: s.strength || null,
          form: s.form,
          packSize: s.pack,
          images: [],
          description: null,
          mrpPaise: s.mrp,
          pricePaise: s.price,
          gstPercent: 12,
          hsn: null,
          prescriptionRequired: s.rx ?? false,
          stock: s.stock,
          lowStockAt: 5,
          batches: [],
          active: !s.hidden,
          createdAt: now,
          updatedAt: now,
        }),
      );

  const wait = () => new Promise<void>((r) => setTimeout(r, delay));
  const movements = new Map<string, PharmacyStockMovement[]>();
  let nextMovement = 1;
  const record = (
    productId: string,
    delta: number,
    reason: PharmacyStockMovement['reason'],
    stockAfter: number,
    note: string | null = null,
  ): PharmacyStockMovement => {
    const movement: PharmacyStockMovement = {
      id: mockId(nextMovement++, 0x1000),
      productId,
      delta,
      stockAfter,
      reason,
      note,
      orderId: null,
      actorName: 'You',
      at: new Date().toISOString(),
    };
    movements.set(productId, [movement, ...(movements.get(productId) ?? [])]);
    return movement;
  };
  for (const p of items) if (p.stock > 0) record(p.id, p.stock, 'received', p.stock);
  const find = (id: string) => {
    const found = items.find((p) => p.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', 'No such product', {});
    return found;
  };
  const put = (p: PharmacyProduct) => {
    items = items.map((x) => (x.id === p.id ? p : x));
    return { ...p };
  };
  const isBlocked = (name: string | undefined) =>
    name !== undefined && MOCK_BLOCKED.some((w) => name.toLowerCase().includes(w));

  const products: PharmacyProductsClient = {
    async list(_unitId, query) {
      await wait();
      const matched = items.filter((p) => matchesFilters(p, query));
      const start = query.cursor ? Number(query.cursor) : 0;
      const slice = matched.slice(start, start + pageSize);
      const end = start + slice.length;
      return {
        items: slice.map((p) => ({ ...p })),
        nextCursor: end < matched.length ? String(end) : null,
        total: matched.length,
      };
    },
    async create(_unitId, body) {
      await wait();
      if (isBlocked(body.name)) throw blockedError();
      const cat = body.categoryId ? catNames[Number.parseInt(body.categoryId, 16) - 1] : undefined;
      const created = withFlags({
        id: mockId(nextId++),
        sku: body.sku ?? null,
        categoryId: body.categoryId ?? null,
        categoryName: cat ?? null,
        name: body.name,
        brand: body.brand ?? null,
        generic: body.generic ?? null,
        strength: body.strength ?? null,
        form: body.form,
        packSize: body.packSize ?? null,
        images: [],
        description: body.description ?? null,
        mrpPaise: body.mrpPaise,
        pricePaise: body.pricePaise,
        gstPercent: body.gstPercent,
        hsn: body.hsn ?? null,
        prescriptionRequired: body.prescriptionRequired,
        stock: body.stock,
        lowStockAt: body.lowStockAt,
        batches: body.batches,
        active: body.active,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      items = [created, ...items];
      if (created.stock > 0) record(created.id, created.stock, 'received', created.stock);
      return { ...created };
    },
    async update(_unitId, productId, body) {
      await wait();
      const current = find(productId);
      if (isBlocked(body.name)) throw blockedError();
      const { categoryId: cid, ...rest } = body;
      const merged = {
        ...current,
        ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
        updatedAt: new Date().toISOString(),
      } as PharmacyProduct;
      if (cid !== undefined) {
        merged.categoryId = cid;
        merged.categoryName = cid ? (catNames[Number.parseInt(cid, 16) - 1] ?? null) : null;
      }
      if (merged.pricePaise > merged.mrpPaise) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Validation failed', {
          issues: [
            { path: 'pricePaise', message: 'The selling price cannot be more than the MRP' },
          ],
        });
      }
      return put(withFlags(merged));
    },
    async addImage(_unitId, productId, file) {
      await wait();
      const current = find(productId);
      if (current.images.length >= PHARMACY_PRODUCT_IMAGES_MAX) {
        throw new ApiError(409, 'CONFLICT', 'Too many pictures', {});
      }
      const url =
        typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : `https://example.invalid/${file.name}`;
      return put({ ...current, images: [...current.images, url] });
    },
    async removeImage(_unitId, productId, index) {
      await wait();
      const current = find(productId);
      return put({ ...current, images: current.images.filter((_, i) => i !== index) });
    },
  };

  const stock: PharmacyStockClient = {
    async adjust(_unitId, productId, body) {
      await wait();
      const parsed = AdjustPharmacyStockRequestSchema.safeParse(body);
      if (!parsed.success) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Validation failed', {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      const current = find(productId);
      const next = applyPharmacyStockDelta(current.stock, parsed.data.delta);
      if (next === null) {
        throw new ApiError(409, 'CONFLICT', 'Not enough stock', { stock: current.stock });
      }
      const movement = record(
        productId,
        parsed.data.delta,
        parsed.data.reason,
        next,
        parsed.data.note ?? null,
      );
      const product = put(withFlags({ ...current, stock: next, updatedAt: movement.at }));
      return { product, movement };
    },
    async movements(_unitId, productId, cursor) {
      await wait();
      find(productId);
      const all = movements.get(productId) ?? [];
      const start = cursor ? Number(cursor) : 0;
      const slice = all.slice(start, start + MOVEMENTS_PAGE);
      const end = start + slice.length;
      return { items: slice, nextCursor: end < all.length ? String(end) : null };
    },
    async importCsv(_unitId, file) {
      await wait();
      const preview = previewImport(await readFileText(file));
      if (preview.fileProblem) {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Validation failed', {
          issues: [{ path: 'file', message: 'The file is not a valid product CSV' }],
        });
      }
      let created = 0;
      let updated = 0;
      const errors: PharmacyImportResult['errors'] = [];
      for (const row of preview.rows) {
        if (!row.product) {
          for (const p of row.problems) {
            errors.push({ row: row.row, field: p.field, message: importProblemEnglish(p.code) });
          }
          continue;
        }
        const r = row.product;
        const catIndex = r.category
          ? catNames.findIndex((n) => n.toLowerCase() === r.category!.toLowerCase())
          : -1;
        const fields = {
          sku: r.sku,
          categoryId: catIndex >= 0 ? categoryId(catIndex + 1) : null,
          categoryName: catIndex >= 0 ? (catNames[catIndex] ?? null) : null,
          name: r.name,
          brand: r.brand,
          generic: r.generic,
          strength: r.strength,
          form: r.form,
          packSize: r.packSize,
          mrpPaise: r.mrpPaise,
          pricePaise: r.pricePaise,
          gstPercent: r.gstPercent as PharmacyProduct['gstPercent'],
          hsn: r.hsn,
          prescriptionRequired: r.prescriptionRequired,
          lowStockAt: r.lowStockAt,
        };
        const existing = r.sku ? items.find((p) => p.sku === r.sku) : undefined;
        if (existing) {
          // Same SKU: update the product. A re-import does not overwrite the stock count.
          put(withFlags({ ...existing, ...fields, updatedAt: new Date().toISOString() }));
          updated += 1;
        } else {
          const id = mockId(nextId++);
          const made = withFlags({
            id,
            ...fields,
            images: [],
            description: null,
            stock: r.stock,
            batches: [],
            active: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          items = [made, ...items];
          if (made.stock > 0) record(id, made.stock, 'import', made.stock);
          created += 1;
        }
      }
      return {
        total: preview.rows.length,
        created,
        updated,
        skipped: preview.invalidCount,
        errors,
      };
    },
  };

  return { products, stock };
}

/** The products part of the mock shop (what the list and form use). */
export function createMockPharmacyProductsClient(
  options: { delayMs?: number; empty?: boolean; pageSize?: number } = {},
): PharmacyProductsClient {
  return createMockPharmacyShop(options).products;
}

let mockShop: ReturnType<typeof createMockPharmacyShop> | undefined;
const sharedMockShop = () => (mockShop ??= createMockPharmacyShop());

let mockClient: PharmacyProductsClient | undefined;

/**
 * The client the screen uses. Mock until the real API is ready: set
 * `NEXT_PUBLIC_PHARMACY_PRODUCTS_API=real` to switch (once PH-15 is merged).
 */
export function getPharmacyProductsClient(): PharmacyProductsClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_PRODUCTS_API === 'real') return realPharmacyProductsClient;
  mockClient ??= sharedMockShop().products;
  return mockClient;
}

/**
 * The client for the stock dialog and the CSV import. Mock until PH-16 and PH-17 are merged: set
 * `NEXT_PUBLIC_PHARMACY_STOCK_API=real` to switch. The mock shares its products with the list.
 */
export function getPharmacyStockClient(): PharmacyStockClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_STOCK_API === 'real') return realPharmacyStockClient;
  return sharedMockShop().stock;
}
