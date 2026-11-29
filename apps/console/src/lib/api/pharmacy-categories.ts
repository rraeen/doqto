import {
  ENDPOINTS,
  PHARMACY_CATEGORIES_MAX,
  PHARMACY_DEFAULT_CATEGORIES,
  PharmacyCategoryListSchema,
  PharmacyCategorySchema,
  type PharmacyCategory,
  type PharmacyCategoryList,
  type UpdatePharmacyCategoryRequest,
} from '@doqto/shared';
import { apiRequest } from '@/lib/api';
import { renumber, sortByOrder, validateCategoryName } from './pharmacy-categories-logic';

/** What the categories screen needs from the server. Real and mock both implement it. */
export interface PharmacyCategoriesClient {
  list(unitId: string): Promise<PharmacyCategoryList>;
  create(unitId: string, body: { name: string; active?: boolean }): Promise<PharmacyCategory>;
  update(
    unitId: string,
    categoryId: string,
    body: UpdatePharmacyCategoryRequest,
  ): Promise<PharmacyCategory>;
  reorder(unitId: string, ids: string[]): Promise<PharmacyCategoryList>;
}

export const pharmacyCategoriesKey = (unitId: string) =>
  ['console', 'pharmacy', 'categories', unitId] as const;

const routes = ENDPOINTS.consolePharmacy;

/** Talks to the real API (PH-14). */
export const realPharmacyCategoriesClient: PharmacyCategoriesClient = {
  list: (unitId) => apiRequest(routes.categories(unitId), { schema: PharmacyCategoryListSchema }),
  create: (unitId, body) =>
    apiRequest(routes.categories(unitId), {
      method: 'POST',
      body,
      schema: PharmacyCategorySchema,
    }),
  update: (unitId, categoryId, body) =>
    apiRequest(routes.category(unitId, categoryId), {
      method: 'PATCH',
      body,
      schema: PharmacyCategorySchema,
    }),
  reorder: (unitId, ids) =>
    apiRequest(routes.categoriesOrder(unitId), {
      method: 'PUT',
      body: { ids },
      schema: PharmacyCategoryListSchema,
    }),
};

// ---- Mock ------------------------------------------------------------------------------------

/** A fake 24-hex id, stable per position, so the mock data passes the same schemas as real data. */
const mockId = (n: number) => n.toString(16).padStart(24, '0');

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export class MockApiError extends Error {
  constructor(
    public readonly code: 'CONFLICT' | 'VALIDATION' | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
  }
}

/** An in-memory shop that starts with the eight default categories. Resets on page reload. */
export function createMockPharmacyCategoriesClient(
  options: { delayMs?: number; empty?: boolean } = {},
): PharmacyCategoriesClient {
  const delay = options.delayMs ?? 150;
  let nextId = PHARMACY_DEFAULT_CATEGORIES.length + 1;
  const counts = [12, 9, 7, 5, 3, 0, 2, 4];
  let items: PharmacyCategory[] = options.empty
    ? []
    : PHARMACY_DEFAULT_CATEGORIES.map((name, i) => ({
        id: mockId(i + 1),
        name,
        slug: slugOf(name),
        order: i,
        active: true,
        productCount: counts[i] ?? 0,
      }));
  const wait = () => new Promise<void>((r) => setTimeout(r, delay));
  const snapshot = (): PharmacyCategoryList => ({
    items: sortByOrder(items).map((c) => ({ ...c })),
  });

  return {
    async list() {
      await wait();
      return snapshot();
    },
    async create(_unitId, body) {
      await wait();
      if (items.length >= PHARMACY_CATEGORIES_MAX) {
        throw new MockApiError('CONFLICT', 'Too many categories');
      }
      if (validateCategoryName(body.name, items)) {
        throw new MockApiError('VALIDATION', 'Invalid or repeated name');
      }
      const name = body.name.trim();
      const created: PharmacyCategory = {
        id: mockId(nextId++),
        name,
        slug: slugOf(name),
        order: items.length,
        active: body.active ?? true,
        productCount: 0,
      };
      items = [...items, created];
      return { ...created };
    },
    async update(_unitId, categoryId, body) {
      await wait();
      const found = items.find((c) => c.id === categoryId);
      if (!found) throw new MockApiError('NOT_FOUND', 'No such category');
      if (body.name !== undefined && validateCategoryName(body.name, items, categoryId)) {
        throw new MockApiError('VALIDATION', 'Invalid or repeated name');
      }
      const updated: PharmacyCategory = {
        ...found,
        name: body.name !== undefined ? body.name.trim() : found.name,
        slug: body.name !== undefined ? slugOf(body.name.trim()) : found.slug,
        active: body.active ?? found.active,
      };
      items = items.map((c) => (c.id === categoryId ? updated : c));
      return { ...updated };
    },
    async reorder(_unitId, ids) {
      await wait();
      const known = new Set(items.map((c) => c.id));
      if (ids.length !== items.length || ids.some((id) => !known.has(id))) {
        throw new MockApiError('CONFLICT', 'Send every category id once');
      }
      const byId = new Map(items.map((c) => [c.id, c]));
      items = renumber(ids.map((id) => byId.get(id)!));
      return snapshot();
    },
  };
}

let mockClient: PharmacyCategoriesClient | undefined;

/**
 * The client the screen uses. Mock until the real API is ready: set
 * `NEXT_PUBLIC_PHARMACY_CATEGORIES_API=real` to switch (once PH-14 is merged).
 */
export function getPharmacyCategoriesClient(): PharmacyCategoriesClient {
  if (process.env.NEXT_PUBLIC_PHARMACY_CATEGORIES_API === 'real') {
    return realPharmacyCategoriesClient;
  }
  mockClient ??= createMockPharmacyCategoriesClient();
  return mockClient;
}
