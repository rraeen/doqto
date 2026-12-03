import { METHOD_METADATA } from '@nestjs/common/constants';
import { PLATFORM_ROLES, platformPermissionsFor, type PlatformRole } from '@doqto/shared';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { PlatformClinicsController } from '../admin/platform-clinics.controller';
import { PlatformDoctorsController } from '../admin/platform-doctors.controller';
import { PlatformProviderTotalsController } from '../admin/platform-provider-totals.controller';
import { PharmacyCashController } from '../pharmacy/pharmacy-cash.controller';
import { PharmacyAdminController } from '../pharmacy/pharmacy-admin.controller';
import { PharmacyAdminOrdersController } from '../pharmacy/pharmacy-admin-orders.controller';
import { PharmacyDeliveryFeeController } from '../pharmacy/pharmacy-delivery-fee.controller';
import { LabAdminProblemsController } from '../labs/lab-problems.controller';
import { PharmacyAdminDisputesController } from '../pharmacy/pharmacy-cases.controllers';
import { PharmacyAdminSettlementsController } from '../pharmacy/pharmacy-settlements.controller';
import { ZonesController } from '../zones/zones.controller';
import { LabNumbersController } from '../labs/lab-numbers.controller';
import {
  PlatformLabCommissionsController,
  PlatformLabSettlementsController,
} from '../labs/lab-settlements.controller';
import { PlatformNotificationsController } from '../notifications/notification-monitor.controller';
import { PlatformSettingsController } from '../settings/platform-settings.controller';
import { AdminPaymentsController } from '../payments/admin-payments.controller';
import { AdminBookingsController } from '../appointments/admin-bookings.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformMeController } from './platform-me.controller';
import { PLATFORM_ANY_ROLE_KEY, PLATFORM_PERMISSION_KEY } from './platform-permission';
import {
  PlatformSecurityController,
  PlatformTotpController,
  PlatformViewLogController,
} from './platform-security.controller';
import { PlatformReportsController } from './platform-reports.controller';
import {
  PlatformApplicationsController,
  PlatformProfileChangesController,
  PlatformReviewsController,
} from './platform.controller';
import { matchesArea, type ZoneArea } from './platform-scope';
import { TeamController } from './team.controller';

/**
 * SC-05: every team role is allowed or refused on every platform route, and a person limited to
 * zone A cannot match zone B.
 */
const CONTROLLERS = [
  PlatformSettingsController,
  PlatformClinicsController,
  AdminPaymentsController,
  AdminBookingsController,
  PlatformDoctorsController,
  PlatformNotificationsController,
  LabNumbersController,
  PlatformMeController,
  PlatformReportsController,
  PlatformProviderTotalsController,
  ZonesController,
  PlatformApplicationsController,
  PlatformProfileChangesController,
  PlatformReviewsController,
  PharmacyAdminController,
  PharmacyAdminOrdersController,
  PharmacyAdminDisputesController,
  LabAdminProblemsController,
  PharmacyAdminSettlementsController,
  PharmacyCashController,
  PharmacyDeliveryFeeController,
  TeamController,
  PlatformTotpController,
  PlatformViewLogController,
  PlatformSecurityController,
  PlatformLabSettlementsController,
  PlatformLabCommissionsController,
];

function routedMethods(ctrl: new (...args: never[]) => unknown): string[] {
  return Object.getOwnPropertyNames(ctrl.prototype).filter((name) => {
    const fn = ctrl.prototype[name as keyof typeof ctrl.prototype];
    return typeof fn === 'function' && Reflect.getMetadata(METHOD_METADATA, fn) !== undefined;
  });
}

const reflector = new Reflector();
const id = new Types.ObjectId().toString();
const rows = CONTROLLERS.flatMap((ctrl) =>
  routedMethods(ctrl).map((method) => ({ ctrl, method, key: `${ctrl.name}.${method}` })),
);
const cases = PLATFORM_ROLES.flatMap((role) => rows.map((row) => ({ ...row, role })));

function guardFor(role: PlatformRole) {
  const account = {
    name: 'Ann',
    status: 'active',
    platformRoles: [role],
    totpConfirmedAt: new Date(),
  };
  const jwt = { verifyAsync: jest.fn(async () => ({ sub: id })) };
  const accounts = { findById: jest.fn(() => ({ exec: async () => account })) };
  return new PlatformAuthGuard(jwt as never, reflector, accounts as never);
}

async function allowed(ctrl: new (...args: never[]) => unknown, method: string, role: PlatformRole) {
  const handler = ctrl.prototype[method as keyof typeof ctrl.prototype];
  const req: { headers: Record<string, string>; platformUser?: unknown } = {
    headers: { authorization: 'Bearer t' },
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => ctrl,
  };
  try {
    await guardFor(role).canActivate(ctx as never);
    return true;
  } catch (err) {
    if ((err as { status?: number }).status === 403) return false;
    throw err;
  }
}

describe('role and zone isolation (SC-05)', () => {
  it.each(cases)('$role on $key is allowed only with that route’s permission', async ({ ctrl, method, role }) => {
    const handler = ctrl.prototype[method as keyof typeof ctrl.prototype];
    const required = reflector.getAllAndOverride<string[] | undefined>(PLATFORM_PERMISSION_KEY, [handler, ctrl]);
    const anyRole = reflector.getAllAndOverride<boolean | undefined>(PLATFORM_ANY_ROLE_KEY, [handler, ctrl]);
    expect(required?.length || anyRole).toBeTruthy();
    const perms = platformPermissionsFor([role]);
    const expectAllow = role === 'super_admin' || Boolean(anyRole) || Boolean(required?.every((p) => perms.includes(p as never)));
    expect(await allowed(ctrl, method, role)).toBe(expectAllow);
  });

  it('a person in zone A cannot read zone B orders, reviews or cash', () => {
    const zoneA = 'a'.repeat(24);
    const zoneB = 'b'.repeat(24);
    const shopA = 'c'.repeat(24);
    const shopB = 'd'.repeat(24);
    const zones: ZoneArea[] = [
      { id: zoneA, city: 'Lucknow', pincodes: ['226001'] },
      { id: zoneB, city: 'Delhi', pincodes: ['110001'] },
    ];
    const user = { roles: ['support'], scope: { mode: 'scoped' as const, zoneIds: [zoneA], shopUnitIds: [shopA] } };
    expect(matchesArea(user, { pincode: '110001' }, zones)).toBe(false);
    expect(matchesArea(user, { city: 'Delhi' }, zones)).toBe(false);
    expect(matchesArea(user, { unitId: shopB }, zones)).toBe(false);
    expect(matchesArea(user, { pincode: '226001' }, zones)).toBe(true);
    expect(matchesArea(user, { unitId: shopA }, zones)).toBe(true);
  });
});
