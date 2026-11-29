import { PharmacyCategoryListSchema } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { createMockPharmacyCategoriesClient } from './pharmacy-categories';
import {
  canAddCategory,
  moveItem,
  orderIds,
  renumber,
  sortByOrder,
  validateCategoryName,
} from './pharmacy-categories-logic';

const cat = (n: number, name = `Cat ${n}`) => ({
  id: n.toString(16).padStart(24, '0'),
  name,
  slug: `cat-${n}`,
  order: n,
  active: true,
  productCount: 0,
});

describe('category name check', () => {
  const existing = [cat(1, 'Vitamins')];
  it('needs 2 to 60 characters after trimming', () => {
    expect(validateCategoryName(' a ', existing)).toBe('tooShort');
    expect(validateCategoryName('', existing)).toBe('tooShort');
    expect(validateCategoryName('ab', existing)).toBeNull();
    expect(validateCategoryName('x'.repeat(60), existing)).toBeNull();
    expect(validateCategoryName('x'.repeat(61), existing)).toBe('tooLong');
  });
  it('rejects a repeat name in any case, but allows keeping your own name', () => {
    expect(validateCategoryName('  vitamins ', existing)).toBe('duplicate');
    expect(validateCategoryName('Vitamins', existing, existing[0]!.id)).toBeNull();
  });
});

describe('reordering', () => {
  const list = [cat(0), cat(1), cat(2)];
  it('moves one step up or down', () => {
    expect(orderIds(moveItem(list, 1, -1))).toEqual([list[1]!.id, list[0]!.id, list[2]!.id]);
    expect(orderIds(moveItem(list, 1, 1))).toEqual([list[0]!.id, list[2]!.id, list[1]!.id]);
  });
  it('does nothing past either end and never changes the input', () => {
    expect(orderIds(moveItem(list, 0, -1))).toEqual(orderIds(list));
    expect(orderIds(moveItem(list, 2, 1))).toEqual(orderIds(list));
    expect(orderIds(moveItem(list, 7, 1))).toEqual(orderIds(list));
    moveItem(list, 0, 1);
    expect(list.map((c) => c.order)).toEqual([0, 1, 2]);
  });
  it('renumbers from 0 and sorts by order', () => {
    const moved = renumber(moveItem(list, 0, 1));
    expect(moved.map((c) => c.order)).toEqual([0, 1, 2]);
    expect(sortByOrder([cat(2), cat(0), cat(1)]).map((c) => c.order)).toEqual([0, 1, 2]);
  });
  it('stops adding at the limit of 50', () => {
    expect(canAddCategory(49)).toBe(true);
    expect(canAddCategory(50)).toBe(false);
  });
});

describe('the mock client', () => {
  const unit = 'a'.repeat(24);
  const make = () => createMockPharmacyCategoriesClient({ delayMs: 0 });

  it('starts with the 8 default categories and returns data the contract accepts', async () => {
    const list = await make().list(unit);
    expect(list.items).toHaveLength(8);
    expect(PharmacyCategoryListSchema.safeParse(list).success).toBe(true);
  });
  it('adds at the end, renames, hides and reorders', async () => {
    const client = make();
    const added = await client.create(unit, { name: 'Eye care' });
    expect(added.order).toBe(8);
    await client.update(unit, added.id, { name: 'Eye and ear', active: false });
    const reordered = await client.reorder(unit, [
      added.id,
      ...(await client.list(unit)).items.filter((c) => c.id !== added.id).map((c) => c.id),
    ]);
    expect(reordered.items[0]).toMatchObject({ name: 'Eye and ear', active: false, order: 0 });
  });
  it('refuses a repeat name and an incomplete reorder', async () => {
    const client = make();
    await expect(client.create(unit, { name: 'vitamins' })).rejects.toThrow();
    await expect(client.reorder(unit, [(await client.list(unit)).items[0]!.id])).rejects.toThrow();
  });
});
