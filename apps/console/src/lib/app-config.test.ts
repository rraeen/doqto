import { PERMISSIONS_BY_KIND } from '@doqto/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AREA_PERMISSION,
  allowedAreas,
  areaAt,
  areasOf,
  canOpenArea,
  isFieldCollector,
  homeFor,
  isWorkspaceType,
  workspaces,
  workspaceTypes,
} from './app-config';

describe('workspaces', () => {
  it('sends each account type to its own dashboard', () => {
    expect(homeFor('doctor')).toBe('/doctor');
    expect(homeFor('lab')).toBe('/lab');
    expect(homeFor('pharmacy')).toBe('/pharmacy');
  });

  it('recognises only the three workspace types', () => {
    for (const t of workspaceTypes) expect(isWorkspaceType(t)).toBe(true);
    expect(isWorkspaceType('admin')).toBe(false);
    expect(isWorkspaceType(undefined)).toBe(false);
  });

  it('keeps every path inside its own workspace, each one unique, with a dashboard first', () => {
    const seen = new Set<string>();
    for (const type of workspaceTypes) {
      const { basePath } = workspaces[type];
      const areas = areasOf(type);
      expect(areas[0]?.key).toBe('dashboard');
      expect(areas[0]?.href).toBe(basePath);
      for (const a of areas) {
        expect(a.href === basePath || a.href.startsWith(basePath + '/')).toBe(true);
        expect(seen.has(a.href)).toBe(false);
        seen.add(a.href);
      }
    }
  });

  it('gives a pharmacy no clinic screens and a lab no pharmacy screens', () => {
    const keys = (t: 'doctor' | 'lab' | 'pharmacy') => areasOf(t).map((a) => a.key);
    expect(keys('pharmacy')).not.toContain('appointments');
    expect(keys('pharmacy')).toContain('orders');
    expect(keys('lab')).not.toContain('orders');
    expect(keys('lab')).toContain('reports');
  });
});

describe('what a staff member may open', () => {
  const owner = { role: 'owner' as const, permissions: [] };
  const staff = (...permissions: string[]) => ({ role: 'staff' as const, permissions });
  const keys = (type: 'doctor' | 'lab' | 'pharmacy', m: Parameters<typeof allowedAreas>[1]) =>
    allowedAreas(type, m).map((a) => a.key);

  it('lets the owner open everything', () => {
    for (const type of workspaceTypes) {
      expect(allowedAreas(type, owner)).toEqual(areasOf(type));
    }
  });

  it('gives staff the dashboard and only the screens that were switched on', () => {
    expect(keys('doctor', staff())).toEqual(['dashboard']);
    expect(keys('doctor', staff('queue', 'messages'))).toEqual(['dashboard', 'queue', 'messages']);
    expect(keys('lab', staff('bookings', 'collection'))).toEqual([
      'dashboard',
      'labBookings',
      'collection',
    ]);
  });

  it('knows a field collector: collection without bookings or reports', () => {
    expect(isFieldCollector(staff('collection'))).toBe(true);
    expect(isFieldCollector(staff('collection', 'catalogue'))).toBe(true);
    expect(isFieldCollector(staff('collection', 'bookings'))).toBe(false);
    expect(isFieldCollector(staff('collection', 'reports'))).toBe(false);
    expect(isFieldCollector(staff('bookings'))).toBe(false);
    expect(isFieldCollector(owner)).toBe(false);
  });

  it('shows one screen for each permission, and a permission opens nothing else', () => {
    for (const type of workspaceTypes) {
      for (const p of PERMISSIONS_BY_KIND[type]) {
        const screens = keys(type, staff(p)).filter((k) => k !== 'dashboard');
        // every permission opens exactly the screen named for it
        expect(screens.map((k) => AREA_PERMISSION[k])).toEqual([p]);
      }
    }
  });

  it('never gives staff the staff, profile or settings screens, whatever they are granted', () => {
    const everything = staff(
      ...PERMISSIONS_BY_KIND.doctor,
      'owner',
      'staff',
      'profile',
      'settings',
    );
    for (const k of ['staff', 'profile', 'settings'] as const) {
      expect(canOpenArea(k, everything)).toBe(false);
    }
  });

  it('asks for a permission that the owner can actually grant on every screen', () => {
    for (const type of workspaceTypes) {
      const grantable: readonly string[] = PERMISSIONS_BY_KIND[type];
      for (const a of areasOf(type)) {
        const need = AREA_PERMISSION[a.key];
        if (need !== null && need !== 'owner') expect(grantable).toContain(need);
      }
    }
  });

  it('finds the screen a path belongs to', () => {
    expect(areaAt('doctor', '/doctor')?.key).toBe('dashboard');
    expect(areaAt('doctor', '/doctor/queue')?.key).toBe('queue');
    expect(areaAt('doctor', '/doctor/queue/')?.key).toBe('queue');
    expect(areaAt('lab', '/lab/bookings/abc')?.key).toBe('labBookings');
    expect(areaAt('lab', '/lab/unknown')).toBeUndefined();
  });
});

describe('the menus', () => {
  it('only link to screens that exist, for every kind of service', () => {
    const missing: string[] = [];
    for (const type of workspaceTypes) {
      for (const a of areasOf(type)) {
        const page = join(
          process.cwd(),
          'src',
          'app',
          '(app)',
          ...a.href.split('/').filter(Boolean),
          'page.tsx',
        );
        if (!existsSync(page)) missing.push(a.href);
      }
    }
    expect(missing).toEqual([]);
  });
});
