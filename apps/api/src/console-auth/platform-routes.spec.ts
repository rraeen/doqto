import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { PlatformClinicsController } from '../admin/platform-clinics.controller';
import { PlatformDoctorsController } from '../admin/platform-doctors.controller';
import { PlatformProviderTotalsController } from '../admin/platform-provider-totals.controller';
import { PharmacyCashController } from '../pharmacy/pharmacy-cash.controller';
import { PharmacyAdminController } from '../pharmacy/pharmacy-admin.controller';
import { PharmacyAdminOrdersController } from '../pharmacy/pharmacy-admin-orders.controller';
import { PharmacyDeliveryFeeController } from '../pharmacy/pharmacy-delivery-fee.controller';
import { PharmacyAdminDisputesController } from '../pharmacy/pharmacy-cases.controllers';
import { PharmacyAdminSettlementsController } from '../pharmacy/pharmacy-settlements.controller';
import { ZonesController } from '../zones/zones.controller';
import { PlatformReportAccessController } from '../labs/labs.controller';
import { LabAdminBookingsController } from '../labs/lab-admin-bookings.controller';
import { LabAdminProblemsController } from '../labs/lab-problems.controller';
import { PlatformLabFeesController } from '../labs/lab-fees.controller';
import {
  PlatformLabCommissionsController,
  PlatformLabSettlementsController,
} from '../labs/lab-settlements.controller';
import { PlatformLabListingsController } from '../labs/lab-moderation.controller';
import { LabNumbersController } from '../labs/lab-numbers.controller';
import { PlatformNotificationsController } from '../notifications/notification-monitor.controller';
import { PlatformSettingsController } from '../settings/platform-settings.controller';
import { AdminPaymentsController } from '../payments/admin-payments.controller';
import { AdminBookingsController } from '../appointments/admin-bookings.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformMeController } from './platform-me.controller';
import { PLATFORM_ANY_ROLE_KEY, PLATFORM_PERMISSION_KEY } from './platform-permission';
import {
  PlatformApplicationsController,
  PlatformProfileChangesController,
  PlatformReviewsController,
} from './platform.controller';
import { PlatformReportsController } from './platform-reports.controller';
import {
  PlatformSecurityController,
  PlatformTotpController,
  PlatformViewLogController,
} from './platform-security.controller';
import { TeamController } from './team.controller';

/** Permission each routed method must resolve to. `any` is `@AnyPlatformRole`. */
const EXPECTED: Record<string, { permission: string; allow: string; deny: string }> = {
  'PlatformMeController.me': { permission: 'any', allow: 'delivery', deny: 'none' },
  'LabNumbersController.read': { permission: 'reports.totals', allow: 'analyst', deny: 'delivery' },
  'PlatformReportsController.totals': {
    permission: 'reports.totals',
    allow: 'analyst',
    deny: 'delivery',
  },
  'PlatformProviderTotalsController.providers': {
    permission: 'reports.totals',
    allow: 'analyst',
    deny: 'delivery',
  },
  'PlatformReportsController.zones': {
    permission: 'reports.totals',
    allow: 'analyst',
    deny: 'delivery',
  },
  'ZonesController.list': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'ZonesController.unassigned': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'ZonesController.assignShop': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'ZonesController.create': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'ZonesController.update': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'ZonesController.remove': { permission: 'zones.manage', allow: 'super_admin', deny: 'verifier' },
  'PlatformApplicationsController.list': {
    permission: 'applications.read',
    allow: 'verifier',
    deny: 'delivery',
  },
  'PlatformApplicationsController.one': {
    permission: 'applications.read',
    allow: 'verifier',
    deny: 'delivery',
  },
  'PlatformApplicationsController.decide': {
    permission: 'applications.decide',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PlatformApplicationsController.remove': {
    permission: 'applications.decide',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PlatformProfileChangesController.list': {
    permission: 'profilechanges.decide',
    allow: 'verifier',
    deny: 'support',
  },
  'PlatformProfileChangesController.one': {
    permission: 'profilechanges.decide',
    allow: 'verifier',
    deny: 'support',
  },
  'PlatformProfileChangesController.decide': {
    permission: 'profilechanges.decide',
    allow: 'verifier',
    deny: 'support',
  },
  'PlatformReviewsController.list': {
    permission: 'reviews.moderate',
    allow: 'moderator',
    deny: 'verifier',
  },
  'PlatformReviewsController.approve': {
    permission: 'reviews.moderate',
    allow: 'moderator',
    deny: 'verifier',
  },
  'PlatformReviewsController.reject': {
    permission: 'reviews.moderate',
    allow: 'moderator',
    deny: 'verifier',
  },
  'PharmacyAdminController.list': { permission: 'providers.read', allow: 'verifier', deny: 'finance' },
  'PharmacyAdminController.one': { permission: 'providers.read', allow: 'verifier', deny: 'finance' },
  'PharmacyAdminController.products': {
    permission: 'providers.read',
    allow: 'verifier',
    deny: 'finance',
  },
  'PharmacyAdminController.hide': {
    permission: 'providers.suspend',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PharmacyAdminController.restore': {
    permission: 'providers.suspend',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PharmacyAdminController.suspend': {
    permission: 'providers.suspend',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PharmacyAdminController.reinstate': {
    permission: 'providers.suspend',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PharmacyAdminController.commissionHistory': {
    permission: 'providers.read',
    allow: 'verifier',
    deny: 'finance',
  },
  'PharmacyAdminController.setCommission': {
    permission: 'fees.manage',
    allow: 'finance',
    deny: 'verifier',
  },
  'PharmacyAdminOrdersController.list': { permission: 'orders.read', allow: 'support', deny: 'delivery' },
  'PharmacyAdminOrdersController.zoneQueue': {
    permission: 'orders.assign',
    allow: 'dispatcher',
    deny: 'finance',
  },
  'PharmacyAdminOrdersController.riders': {
    permission: 'orders.assign',
    allow: 'dispatcher',
    deny: 'delivery',
  },
  'PharmacyAdminOrdersController.mine': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'support',
  },
  'PharmacyAdminOrdersController.myDay': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'support',
  },
  'PharmacyAdminOrdersController.dispatchSettings': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'dispatcher',
  },
  'PharmacyAdminOrdersController.saveDispatchSettings': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'dispatcher',
  },
  'PharmacyAdminOrdersController.assign': {
    permission: 'orders.assign',
    allow: 'dispatcher',
    deny: 'delivery',
  },
  'PharmacyAdminOrdersController.release': {
    permission: 'orders.assign',
    allow: 'dispatcher',
    deny: 'delivery',
  },
  'PharmacyAdminOrdersController.claim': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'dispatcher',
  },
  'PharmacyAdminOrdersController.fail': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'support',
  },
  'PharmacyAdminOrdersController.one': { permission: 'orders.read', allow: 'support', deny: 'delivery' },
  'PharmacyAdminOrdersController.outForDelivery': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'support',
  },
  'PharmacyAdminOrdersController.deliver': {
    permission: 'orders.deliver',
    allow: 'delivery',
    deny: 'support',
  },
  'PharmacyAdminOrdersController.unlock': {
    permission: 'orders.cancel',
    allow: 'support',
    deny: 'delivery',
  },
  'PharmacyAdminOrdersController.codRefund': {
    permission: 'orders.cancel',
    allow: 'support',
    deny: 'delivery',
  },
  'PharmacyAdminOrdersController.cancel': {
    permission: 'orders.cancel',
    allow: 'support',
    deny: 'dispatcher',
  },
  'PharmacyAdminDisputesController.list': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'finance',
  },
  'PharmacyAdminDisputesController.one': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'finance',
  },
  'PharmacyAdminDisputesController.resolve': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'finance',
  },
  'PharmacyAdminSettlementsController.list': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyAdminSettlementsController.export': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyAdminSettlementsController.generate': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyAdminSettlementsController.generateAll': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyAdminSettlementsController.one': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyAdminSettlementsController.pay': {
    permission: 'settlements.manage',
    allow: 'finance',
    deny: 'support',
  },
  'PharmacyCashController.day': { permission: 'cash.manage', allow: 'finance', deny: 'analyst' },
  'PharmacyCashController.deposit': { permission: 'cash.manage', allow: 'finance', deny: 'analyst' },
  'PharmacyCashController.close': { permission: 'cash.manage', allow: 'finance', deny: 'analyst' },
  'PharmacyDeliveryFeeController.get': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PharmacyDeliveryFeeController.set': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'TeamController.list': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.disable': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.update': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.invite': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.resend': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.cancel': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'TeamController.resetTotp': { permission: 'team.manage', allow: 'super_admin', deny: 'finance' },
  'PlatformTotpController.setup': { permission: 'any', allow: 'finance', deny: 'none' },
  'PlatformTotpController.confirm': { permission: 'any', allow: 'finance', deny: 'none' },
  'PlatformViewLogController.list': { permission: 'audit.read', allow: 'finance', deny: 'analyst' },
  'LabAdminBookingsController.list': { permission: 'orders.read', allow: 'support', deny: 'delivery' },
  'LabAdminBookingsController.one': { permission: 'orders.read', allow: 'support', deny: 'delivery' },
  'LabAdminProblemsController.list': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'dispatcher',
  },
  'LabAdminProblemsController.one': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'dispatcher',
  },
  'LabAdminProblemsController.resolve': {
    permission: 'disputes.resolve',
    allow: 'support',
    deny: 'finance',
  },
  'PlatformReportAccessController.list': {
    permission: 'audit.read',
    allow: 'finance',
    deny: 'analyst',
  },
  'PlatformReportAccessController.labActions': {
    permission: 'audit.read',
    allow: 'finance',
    deny: 'analyst',
  },
  'PlatformLabFeesController.list': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabFeesController.one': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabFeesController.set': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabFeesController.pay': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabSettlementsController.list': { permission: 'settlements.manage', allow: 'finance', deny: 'support' },
  'PlatformLabSettlementsController.labs': { permission: 'settlements.manage', allow: 'finance', deny: 'analyst' },
  'PlatformLabSettlementsController.export': { permission: 'settlements.manage', allow: 'finance', deny: 'support' },
  'PlatformLabSettlementsController.generate': { permission: 'settlements.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabSettlementsController.generateAll': { permission: 'settlements.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabSettlementsController.one': { permission: 'settlements.manage', allow: 'finance', deny: 'support' },
  'PlatformLabSettlementsController.pay': { permission: 'settlements.manage', allow: 'finance', deny: 'dispatcher' },
  'PlatformLabCommissionsController.one': { permission: 'fees.manage', allow: 'finance', deny: 'verifier' },
  'PlatformLabCommissionsController.set': { permission: 'fees.manage', allow: 'finance', deny: 'support' },
  'PlatformLabListingsController.list': {
    permission: 'providers.read',
    allow: 'support',
    deny: 'finance',
  },
  'PlatformLabListingsController.one': {
    permission: 'providers.read',
    allow: 'verifier',
    deny: 'finance',
  },
  'PlatformLabListingsController.hideLab': {
    permission: 'providers.hide',
    allow: 'support',
    deny: 'moderator',
  },
  'PlatformLabListingsController.unhideLab': {
    permission: 'providers.hide',
    allow: 'verifier',
    deny: 'moderator',
  },
  'PlatformLabListingsController.hideTest': {
    permission: 'providers.hide',
    allow: 'support',
    deny: 'dispatcher',
  },
  'PlatformLabListingsController.unhideTest': {
    permission: 'providers.hide',
    allow: 'verifier',
    deny: 'finance',
  },
  'PlatformNotificationsController.summary': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'analyst',
  },
  'PlatformNotificationsController.list': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'support',
  },
  'PlatformNotificationsController.retry': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'finance',
  },
  'AdminBookingsController.list': { permission: 'orders.read', allow: 'dispatcher', deny: 'finance' },
  'AdminBookingsController.one': { permission: 'orders.read', allow: 'support', deny: 'verifier' },
  'AdminBookingsController.cancel': { permission: 'orders.cancel', allow: 'support', deny: 'dispatcher' },
  'AdminPaymentsController.list': { permission: 'payments.read', allow: 'finance', deny: 'support' },
  'AdminPaymentsController.one': { permission: 'payments.read', allow: 'finance', deny: 'verifier' },
  'AdminPaymentsController.retry': { permission: 'settlements.manage', allow: 'finance', deny: 'analyst' },
  'PlatformClinicsController.list': { permission: 'providers.read', allow: 'support', deny: 'finance' },
  'PlatformClinicsController.one': { permission: 'providers.read', allow: 'moderator', deny: 'analyst' },
  'PlatformClinicsController.suspend': { permission: 'providers.suspend', allow: 'verifier', deny: 'support' },
  'PlatformClinicsController.restore': { permission: 'providers.suspend', allow: 'verifier', deny: 'moderator' },
  'PlatformDoctorsController.list': { permission: 'providers.read', allow: 'support', deny: 'finance' },
  'PlatformDoctorsController.one': { permission: 'providers.read', allow: 'moderator', deny: 'analyst' },
  'PlatformDoctorsController.suspend': { permission: 'providers.suspend', allow: 'verifier', deny: 'support' },
  'PlatformDoctorsController.restore': { permission: 'providers.suspend', allow: 'verifier', deny: 'moderator' },
  'PlatformSettingsController.get': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'finance',
  },
  'PlatformSettingsController.save': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'analyst',
  },
  'PlatformSecurityController.get': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'finance',
  },
  'PlatformSecurityController.save': {
    permission: 'settings.manage',
    allow: 'super_admin',
    deny: 'finance',
  },
};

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
  PharmacyAdminSettlementsController,
  PharmacyCashController,
  PharmacyDeliveryFeeController,
  TeamController,
  PlatformTotpController,
  PlatformViewLogController,
  PlatformReportAccessController,
  LabAdminBookingsController,
  LabAdminProblemsController,
  PlatformSecurityController,
  PlatformLabFeesController,
  PlatformLabListingsController,
  PlatformLabSettlementsController,
  PlatformLabCommissionsController,
];

function routedMethods(ctrl: new (...args: never[]) => unknown): string[] {
  return Object.getOwnPropertyNames(ctrl.prototype).filter((name) => {
    const fn = ctrl.prototype[name as keyof typeof ctrl.prototype];
    return typeof fn === 'function' && Reflect.getMetadata(METHOD_METADATA, fn) !== undefined;
  });
}

const rows = CONTROLLERS.flatMap((ctrl) =>
  routedMethods(ctrl).map((method) => {
    const key = `${ctrl.name}.${method}`;
    const expected = EXPECTED[key];
    if (!expected) throw new Error(`No permission for ${key}`);
    return { controller: ctrl.name, method, ctrl, ...expected };
  }),
);

const id = new Types.ObjectId().toString();
const reflector = new Reflector();

function guardFor(role: string) {
  const account =
    role === 'none'
      ? { name: 'Ann', status: 'active' }
      : role === 'admin'
        ? { name: 'Ann', status: 'active', platformRole: 'admin', totpConfirmedAt: new Date() }
        : { name: 'Ann', status: 'active', platformRoles: [role], totpConfirmedAt: new Date() };
  const jwt = { verifyAsync: jest.fn(async () => ({ sub: id })) };
  const accounts = { findById: jest.fn(() => ({ exec: async () => account })) };
  return new PlatformAuthGuard(jwt as never, reflector, accounts as never);
}

async function run(row: (typeof rows)[number], role: string) {
  const handler = row.ctrl.prototype[row.method as keyof typeof row.ctrl.prototype];
  const required = reflector.getAllAndOverride<string[] | undefined>(PLATFORM_PERMISSION_KEY, [
    handler,
    row.ctrl,
  ]);
  const anyRole = reflector.getAllAndOverride<boolean | undefined>(PLATFORM_ANY_ROLE_KEY, [
    handler,
    row.ctrl,
  ]);
  if (!required?.length && !anyRole) throw new Error(`${row.controller}.${row.method} has no permission`);
  const req: { headers: Record<string, string>; platformUser?: unknown } = {
    headers: { authorization: 'Bearer t' },
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => row.ctrl,
  };
  const ok = await guardFor(role).canActivate(ctx as never);
  return { ok };
}

describe('platform route permissions (TM-06)', () => {
  it('covers every routed method and no extra row', () => {
    const found = CONTROLLERS.flatMap((ctrl) => routedMethods(ctrl).map((method) => `${ctrl.name}.${method}`));
    expect(found.sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(rows)('$controller.$method allows $allow and rejects $deny', async (row) => {
    const handler = row.ctrl.prototype[row.method as keyof typeof row.ctrl.prototype];
    const required = reflector.getAllAndOverride<string[] | undefined>(PLATFORM_PERMISSION_KEY, [
      handler,
      row.ctrl,
    ]);
    const anyRole = reflector.getAllAndOverride<boolean | undefined>(PLATFORM_ANY_ROLE_KEY, [
      handler,
      row.ctrl,
    ]);
    expect(anyRole ? 'any' : required?.[0]).toBe(row.permission);
    expect((await run(row, row.allow)).ok).toBe(true);
    if (row.deny === 'none') {
      await expect(run(row, 'none')).rejects.toMatchObject({ status: 403 });
      return;
    }
    await expect(run(row, row.deny)).rejects.toMatchObject({
      status: 403,
      message: 'Not allowed for your role',
    });
  });

  it('a legacy admin still passes every platform route', async () => {
    for (const row of rows) expect((await run(row, 'admin')).ok).toBe(true);
  });
});
