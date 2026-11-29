import { PERMISSIONS_BY_KIND, PHARMACY_ROLE_PERMISSIONS } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { AREA_PERMISSION, allowedAreas, areasOf, type Member } from './app-config';

const owner: Member = { role: 'owner', permissions: [] };
const manager: Member = { role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.manager] };
const pharmacist: Member = {
  role: 'staff',
  permissions: [...PHARMACY_ROLE_PERMISSIONS.pharmacist],
};
const nobody: Member = { role: 'staff', permissions: [] };

const menu = (m: Member) => allowedAreas('pharmacy', m).map((a) => a.key);

describe('pharmacy menus by role (PH-22)', () => {
  it('shows the owner every screen', () => {
    expect(menu(owner)).toEqual(areasOf('pharmacy').map((a) => a.key));
  });

  it('shows a manager everything except staff management', () => {
    expect(menu(manager)).toEqual([
      'dashboard',
      'orders',
      'products',
      'categories',
      'dispatch',
      'shopProfile',
      'shopSettings',
    ]);
  });

  it('shows a pharmacist orders, products (with stock) and categories, and no shop setup', () => {
    expect(menu(pharmacist)).toEqual(['dashboard', 'orders', 'products', 'categories']);
  });

  it('shows staff without permissions only the dashboard', () => {
    expect(menu(nobody)).toEqual(['dashboard']);
  });

  it('has no delivery role and keeps the staff screen for the owner alone', () => {
    expect(AREA_PERMISSION.staff).toBe('owner');
    expect(PERMISSIONS_BY_KIND.pharmacy as readonly string[]).not.toContain('delivery');
    for (const m of [manager, pharmacist, nobody]) expect(menu(m)).not.toContain('staff');
  });

  it('opens exactly one screen for each pharmacy permission', () => {
    for (const p of PERMISSIONS_BY_KIND.pharmacy) {
      const screens = menu({ role: 'staff', permissions: [p] }).filter((k) => k !== 'dashboard');
      expect(screens.map((k) => AREA_PERMISSION[k])).toEqual([p]);
    }
  });
});
