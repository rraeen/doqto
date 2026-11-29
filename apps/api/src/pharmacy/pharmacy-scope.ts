import type { Workspace } from '@doqto/shared';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/http/app-exception';
import { requirePermission, type WorkspacesService } from '../console-auth/workspaces.service';

/**
 * What a route needs (PH-22): `'member'` is any member of the approved pharmacy; a list is the
 * permissions of which the member needs at least one (the owner has them all). A staff member holds
 * the permissions the owner gave them, usually through the manager or pharmacist role.
 */
export type PharmacyNeed = 'member' | readonly string[];

/** The need of each route group, in one place. */
export const PHARMACY_NEED = {
  shopRead: 'member',
  /** `PUT /shop`; which part may change is checked against the other two (see the shop service). */
  shopWrite: ['shopProfile', 'shopSettings'],
  /** The open / closed switch. */
  shopOpen: ['orders', 'products'],
  categoriesRead: ['categories', 'products'],
  categoriesWrite: ['categories'],
  productsRead: ['products', 'orders'],
  productsWrite: ['products'],
  stockRead: ['products', 'orders'],
  stockWrite: ['products'],
  importRead: ['products'],
  importWrite: ['products'],
  /** Orders (PH-46): the inbox, accept, reject, pack and cancel. */
  ordersRead: ['orders'],
  ordersWrite: ['orders'],
  /** Marking an order dispatched = ready for Doqto delivery. A pharmacist does not have it. */
  ordersDispatch: ['dispatch'],
} as const satisfies Record<string, PharmacyNeed>;

/**
 * The approved pharmacy this account may work on, for every pharmacy console route. A non-member
 * is refused (403), a service that is not a pharmacy is 404, one not yet approved is 403, and a
 * member without the needed permission is 403.
 */
export async function pharmacyScope(
  workspaces: WorkspacesService,
  accountId: string,
  unitId: string,
  need: PharmacyNeed,
): Promise<Workspace> {
  let ws: Workspace;
  try {
    ws = await workspaces.open(accountId, unitId);
  } catch (e) {
    if (e instanceof AppException && e.getStatus() === HttpStatus.NOT_FOUND) {
      throw AppException.forbidden('Not allowed for your account');
    }
    throw e;
  }
  if (ws.kind !== 'pharmacy') throw AppException.notFound('This service is not a pharmacy');
  if (ws.status !== 'verified') {
    throw AppException.forbidden('The shop opens once Doqto approves your application');
  }
  if (need !== 'member') requirePermission(ws, ...need);
  return ws;
}
