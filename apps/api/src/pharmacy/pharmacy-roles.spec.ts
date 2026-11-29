import { PERMISSIONS_BY_KIND, PHARMACY_ROLE_PERMISSIONS, type Workspace } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { UploadedBlob } from '../common/http/upload';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyCategoriesService } from './pharmacy-categories.service';
import { PharmacyImportService } from './pharmacy-import.service';
import { PharmacyProductsService } from './pharmacy-products.service';
import { PharmacyShopService } from './pharmacy-shop.service';
import { PharmacyStockService } from './pharmacy-stock.service';

/**
 * PH-22: every role against every route group. The services are built with empty fake models: a
 * call that gets past the permission check stops with a validation error or a missing-model error,
 * anything else than 403. So a route is "allowed" for a role when it does not answer 403.
 */
const unitId = new Types.ObjectId().toHexString();
const other = new Types.ObjectId().toHexString();

type Role = 'owner' | 'manager' | 'pharmacist' | 'staffNone' | 'outsider';

const member = (role: Role): Pick<Workspace, 'role' | 'permissions'> => {
  if (role === 'owner') return { role: 'owner', permissions: [] };
  if (role === 'manager')
    return { role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.manager] };
  if (role === 'pharmacist') {
    return { role: 'staff', permissions: [...PHARMACY_ROLE_PERMISSIONS.pharmacist] };
  }
  return { role: 'staff', permissions: [] };
};

function services(role: Role) {
  const workspaces = {
    open: () =>
      role === 'outsider'
        ? Promise.reject(AppException.notFound('Service not found'))
        : Promise.resolve({
            id: unitId,
            kind: 'pharmacy',
            status: 'verified',
            ...member(role),
          }),
  } as unknown as WorkspacesService;
  const none = {} as never;
  const products = new PharmacyProductsService(none, none, none, none, workspaces);
  const stock = new PharmacyStockService(none, none, none, products, workspaces);
  return {
    shop: new PharmacyShopService(none, workspaces, none),
    categories: new PharmacyCategoriesService(none, none, workspaces),
    products,
    stock,
    importer: new PharmacyImportService(none, none, none, products, stock, workspaces),
  };
}

const file: UploadedBlob = {
  buffer: Buffer.from('x'),
  size: 1,
  mimetype: 'text/csv',
  originalname: 'a.csv',
};

type Group = (s: ReturnType<typeof services>) => Promise<unknown>;
const groups: Record<string, Group> = {
  'shop read': (s) => s.shop.get('a', unitId),
  'shop profile and delivery write': (s) => s.shop.put('a', unitId, {}),
  'open / closed toggle': (s) => s.shop.setOpen('a', unitId, {}),
  'categories read': (s) => s.categories.listFor('a', unitId),
  'categories write': (s) => s.categories.create('a', unitId, {}),
  'products read': (s) => s.products.list('a', unitId, {}),
  'products write': (s) => s.products.create('a', unitId, {}),
  'products hide': (s) => s.products.hide('a', unitId, other),
  pictures: (s) => s.products.addImage('a', unitId, other, file),
  'stock adjust': (s) => s.stock.adjust('a', unitId, other, {}),
  'stock history': (s) => s.stock.history('a', unitId, other, {}),
  'import template': (s) => s.importer.template('a', unitId),
  'import file': (s) => s.importer.import('a', unitId, file),
};

/** The route groups each role may use. */
const allowed: Record<Role, readonly string[]> = {
  owner: Object.keys(groups),
  manager: Object.keys(groups),
  pharmacist: Object.keys(groups).filter((g) => g !== 'shop profile and delivery write'),
  staffNone: ['shop read'],
  outsider: [],
};

async function status(run: Promise<unknown>): Promise<number | 'ok'> {
  try {
    await run;
    return 'ok';
  } catch (e) {
    return e instanceof AppException ? e.getStatus() : 0;
  }
}

describe('pharmacy roles against route groups (PH-22)', () => {
  for (const role of ['owner', 'manager', 'pharmacist', 'staffNone', 'outsider'] as const) {
    describe(role, () => {
      for (const [name, call] of Object.entries(groups)) {
        const may = allowed[role].includes(name);
        it(`${may ? 'may use' : 'gets 403 for'} ${name}`, async () => {
          const result = await status(call(services(role)));
          if (may) expect(result).not.toBe(403);
          else expect(result).toBe(403);
        });
      }
    });
  }

  it('gives a manager every permission an owner can hand out, and a pharmacist a smaller set', () => {
    expect([...PHARMACY_ROLE_PERMISSIONS.manager].sort()).toEqual(
      [...PERMISSIONS_BY_KIND.pharmacy].sort(),
    );
    expect(PHARMACY_ROLE_PERMISSIONS.pharmacist).toEqual(['orders', 'products', 'categories']);
    for (const p of PHARMACY_ROLE_PERMISSIONS.pharmacist) {
      expect(PERMISSIONS_BY_KIND.pharmacy as readonly string[]).toContain(p);
    }
  });

  it('has no delivery role and keeps revenue, settlements and bank out of the grantable list', () => {
    expect(Object.keys(PHARMACY_ROLE_PERMISSIONS)).toEqual(['manager', 'pharmacist']);
    for (const p of ['revenue', 'settlements', 'bank']) {
      expect(PERMISSIONS_BY_KIND.pharmacy as readonly string[]).not.toContain(p);
    }
  });
});
