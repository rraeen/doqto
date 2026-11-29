import { PHARMACY_CATEGORIES_MAX, type PharmacyCategory } from '@doqto/shared';

/** The shape of the shop's category list, kept as pure functions so they are easy to test. */

export type CategoryNameProblem = 'tooShort' | 'tooLong' | 'duplicate';

export const CATEGORY_NAME_MIN = 2;
export const CATEGORY_NAME_MAX = 60;

/** Checks a name the way the API will (2 to 60 characters, trimmed); also blocks a repeat name. */
export function validateCategoryName(
  raw: string,
  existing: readonly Pick<PharmacyCategory, 'id' | 'name'>[],
  ignoreId?: string,
): CategoryNameProblem | null {
  const name = raw.trim();
  if (name.length < CATEGORY_NAME_MIN) return 'tooShort';
  if (name.length > CATEGORY_NAME_MAX) return 'tooLong';
  const lower = name.toLocaleLowerCase();
  const taken = existing.some(
    (c) => c.id !== ignoreId && c.name.trim().toLocaleLowerCase() === lower,
  );
  return taken ? 'duplicate' : null;
}

export const canAddCategory = (count: number): boolean => count < PHARMACY_CATEGORIES_MAX;

/** Sorts by the `order` field, the way the shop and its patients see the list. */
export const sortByOrder = <T extends Pick<PharmacyCategory, 'order'>>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => a.order - b.order);

/** Moves one item a step up (-1) or down (+1). Returns a copy unchanged at either end. */
export function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved as T);
  return next;
}

/** The ids in their order, which is exactly what `PUT .../categories/order` wants. */
export const orderIds = (items: readonly Pick<PharmacyCategory, 'id'>[]): string[] =>
  items.map((c) => c.id);

/** Gives each item its 0-based position, as the server would after a reorder. */
export const renumber = <T extends PharmacyCategory>(items: readonly T[]): T[] =>
  items.map((c, i) => ({ ...c, order: i }));
