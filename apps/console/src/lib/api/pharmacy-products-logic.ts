import {
  CreatePharmacyProductRequestSchema,
  PHARMACY_GST_PERCENTS,
  PHARMACY_HSN_REGEX,
  PHARMACY_IMAGE_MAX_BYTES,
  PHARMACY_IMAGE_MIME_TYPES,
  PHARMACY_PRODUCT_IMAGES_MAX,
  PHARMACY_PRODUCT_PRICE_MAX_PAISE,
  PHARMACY_STOCK_MAX,
  type CreatePharmacyProductRequest,
  type PharmacyProduct,
  type PharmacyProductForm,
  type UpdatePharmacyProductRequest,
} from '@doqto/shared';

/** Pure rules for the product list and form (PH-20), kept apart from React so they are easy to test. */

// ---- Money -----------------------------------------------------------------------------------

/** "12.5" or "12" or "1,250.00" to paise (integer). `null` when it is not a rupee amount. */
export function rupeesToPaise(text: string): number | null {
  const clean = text.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Paise to a plain rupee string for an input box ("12.50"; whole rupees stay "12"). */
export function paiseToRupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}

/** For display: "₹1,250.50". */
export const formatRupees = (paise: number): string =>
  '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

// ---- The form's draft ------------------------------------------------------------------------

/** Everything the form edits, as the text the person typed. */
export interface ProductDraft {
  name: string;
  brand: string;
  generic: string;
  strength: string;
  form: PharmacyProductForm;
  packSize: string;
  categoryId: string;
  sku: string;
  description: string;
  mrp: string;
  price: string;
  gstPercent: string;
  hsn: string;
  prescriptionRequired: boolean;
  stock: string;
  lowStockAt: string;
  active: boolean;
}

export const emptyDraft = (): ProductDraft => ({
  name: '',
  brand: '',
  generic: '',
  strength: '',
  form: 'tablet',
  packSize: '',
  categoryId: '',
  sku: '',
  description: '',
  mrp: '',
  price: '',
  gstPercent: '12',
  hsn: '',
  prescriptionRequired: false,
  stock: '0',
  lowStockAt: '5',
  active: true,
});

export const draftOf = (p: PharmacyProduct): ProductDraft => ({
  name: p.name,
  brand: p.brand ?? '',
  generic: p.generic ?? '',
  strength: p.strength ?? '',
  form: p.form,
  packSize: p.packSize ?? '',
  categoryId: p.categoryId ?? '',
  sku: '',
  description: p.description ?? '',
  mrp: paiseToRupees(p.mrpPaise),
  price: paiseToRupees(p.pricePaise),
  gstPercent: String(p.gstPercent),
  hsn: p.hsn ?? '',
  prescriptionRequired: p.prescriptionRequired,
  stock: String(p.stock),
  lowStockAt: String(p.lowStockAt),
  active: p.active,
});

export type ProductField =
  | 'name'
  | 'sku'
  | 'mrp'
  | 'price'
  | 'hsn'
  | 'stock'
  | 'lowStockAt'
  | 'gstPercent'
  | 'description'
  | 'brand'
  | 'generic'
  | 'strength'
  | 'packSize';

/** A problem with one field. `server` carries the API's own message (shown as is). */
export type FieldProblem =
  | { code: 'nameShort' | 'nameLong' }
  | { code: 'mrpInvalid' | 'priceInvalid' | 'priceAboveMrp' }
  | { code: 'hsnInvalid' | 'stockInvalid' | 'lowStockInvalid' | 'gstInvalid' | 'skuInvalid' }
  | { code: 'tooLong' }
  | { code: 'server'; message: string };

export type DraftProblems = Partial<Record<ProductField, FieldProblem>>;

const MAX_LENGTHS: Partial<Record<ProductField, number>> = {
  brand: 80,
  generic: 160,
  strength: 40,
  packSize: 60,
  description: 2000,
};

const intOf = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text) : null);

/** Checks the draft with friendly codes; `isNew` means the stock count is being set. */
export function validateDraft(d: ProductDraft, isNew: boolean): DraftProblems {
  const problems: DraftProblems = {};
  const name = d.name.trim();
  if (name.length < 2) problems.name = { code: 'nameShort' };
  else if (name.length > 160) problems.name = { code: 'nameLong' };

  const mrp = rupeesToPaise(d.mrp);
  const price = rupeesToPaise(d.price);
  if (mrp === null || mrp < 1 || mrp > PHARMACY_PRODUCT_PRICE_MAX_PAISE) {
    problems.mrp = { code: 'mrpInvalid' };
  }
  if (price === null || price < 1 || price > PHARMACY_PRODUCT_PRICE_MAX_PAISE) {
    problems.price = { code: 'priceInvalid' };
  } else if (mrp !== null && !problems.mrp && price > mrp) {
    problems.price = { code: 'priceAboveMrp' };
  }

  if (!(PHARMACY_GST_PERCENTS as readonly number[]).includes(Number(d.gstPercent))) {
    problems.gstPercent = { code: 'gstInvalid' };
  }
  if (d.hsn.trim() !== '' && !PHARMACY_HSN_REGEX.test(d.hsn.trim())) {
    problems.hsn = { code: 'hsnInvalid' };
  }
  if (d.sku.trim() !== '' && !/^[A-Za-z0-9._-]{1,40}$/.test(d.sku.trim())) {
    problems.sku = { code: 'skuInvalid' };
  }
  const low = intOf(d.lowStockAt);
  if (low === null || low > PHARMACY_STOCK_MAX) problems.lowStockAt = { code: 'lowStockInvalid' };
  if (isNew) {
    const stock = intOf(d.stock);
    if (stock === null || stock > PHARMACY_STOCK_MAX) problems.stock = { code: 'stockInvalid' };
  }
  for (const [field, max] of Object.entries(MAX_LENGTHS) as [ProductField, number][]) {
    if ((d[field as keyof ProductDraft] as string).trim().length > max) {
      problems[field] = { code: 'tooLong' };
    }
  }
  return problems;
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The body for a new product. Call only after `validateDraft` found nothing. */
export function toCreateRequest(d: ProductDraft): CreatePharmacyProductRequest {
  return CreatePharmacyProductRequestSchema.parse({
    name: d.name.trim(),
    form: d.form,
    mrpPaise: rupeesToPaise(d.mrp),
    pricePaise: rupeesToPaise(d.price),
    sku: orNull(d.sku),
    categoryId: d.categoryId === '' ? null : d.categoryId,
    brand: orNull(d.brand),
    generic: orNull(d.generic),
    strength: orNull(d.strength),
    packSize: orNull(d.packSize),
    description: orNull(d.description),
    gstPercent: Number(d.gstPercent),
    hsn: orNull(d.hsn),
    prescriptionRequired: d.prescriptionRequired,
    stock: Number(d.stock),
    lowStockAt: Number(d.lowStockAt),
    active: d.active,
  });
}

/** The body for an edit: every field but the stock count (that has its own route, PH-21). */
export function toUpdateRequest(d: ProductDraft): UpdatePharmacyProductRequest {
  const { stock: _stock, ...rest } = toCreateRequest({ ...d, stock: '0' });
  void _stock;
  // `sku` is only sent when typed, so an edit never wipes a code the form did not load.
  if (d.sku.trim() === '') delete (rest as { sku?: unknown }).sku;
  const { batches: _batches, ...body } = rest;
  void _batches;
  return body;
}

/** Turns the API's `VALIDATION_FAILED` issues (for example a blocked drug name) into field problems. */
export function problemsFromIssues(
  issues: readonly { path: string; message: string }[] | undefined,
): DraftProblems {
  const map: Record<string, ProductField> = {
    name: 'name',
    mrpPaise: 'mrp',
    pricePaise: 'price',
    gstPercent: 'gstPercent',
    hsn: 'hsn',
    sku: 'sku',
    stock: 'stock',
    lowStockAt: 'lowStockAt',
    brand: 'brand',
    generic: 'generic',
    strength: 'strength',
    packSize: 'packSize',
    description: 'description',
  };
  const problems: DraftProblems = {};
  for (const issue of issues ?? []) {
    const field = map[issue.path];
    if (field && !problems[field]) problems[field] = { code: 'server', message: issue.message };
  }
  return problems;
}

// ---- List helpers ----------------------------------------------------------------------------

export type StockBadge = 'out' | 'low' | null;

/** Which badge a row shows. Uses the server's flags when present, else the same rule. */
export function stockBadge(p: Pick<PharmacyProduct, 'stock' | 'lowStockAt'>): StockBadge {
  if (p.stock === 0) return 'out';
  return p.stock <= p.lowStockAt ? 'low' : null;
}

export interface ProductFilters {
  q: string;
  categoryId: string;
  status: 'all' | 'active' | 'hidden';
  stock: 'all' | 'low' | 'out';
}
export const NO_FILTERS: ProductFilters = { q: '', categoryId: '', status: 'all', stock: 'all' };

/** Does a product pass the filters? The mock uses this; the real API does it on the server. */
export function matchesFilters(p: PharmacyProduct, f: ProductFilters): boolean {
  const q = f.q.trim().toLocaleLowerCase();
  if (q) {
    const hay = [p.name, p.brand, p.generic].filter(Boolean).join(' ').toLocaleLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (f.categoryId && p.categoryId !== f.categoryId) return false;
  if (f.status === 'active' && !p.active) return false;
  if (f.status === 'hidden' && p.active) return false;
  const badge = stockBadge(p);
  if (f.stock === 'out' && badge !== 'out') return false;
  if (f.stock === 'low' && badge !== 'low') return false;
  return true;
}

// ---- Pictures --------------------------------------------------------------------------------

export type ImageProblem = 'type' | 'size' | 'limit';

/** Can this file be added when `current` pictures are already there? */
export function checkImage(
  file: { type: string; size: number },
  current: number,
): ImageProblem | null {
  if (current >= PHARMACY_PRODUCT_IMAGES_MAX) return 'limit';
  if (!(PHARMACY_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size > PHARMACY_IMAGE_MAX_BYTES) return 'size';
  return null;
}
