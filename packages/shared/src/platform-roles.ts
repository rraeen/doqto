import { z } from 'zod';

export const PLATFORM_ROLES = [
  'super_admin',
  'verifier',
  'moderator',
  'dispatcher',
  'delivery',
  'support',
  'finance',
  'analyst',
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_PERMISSIONS = [
  'team.manage',
  'zones.manage',
  'settings.manage',
  'applications.read',
  'applications.decide',
  'profilechanges.decide',
  'providers.read',
  'providers.suspend',
  /** Hide a lab or one test from the public pages, and show it again (LB-23). */
  'providers.hide',
  'reviews.moderate',
  'orders.read',
  'orders.assign',
  'orders.deliver',
  'orders.cancel',
  'disputes.resolve',
  'pii.phone',
  'pii.address',
  'payments.read',
  'settlements.manage',
  'cash.manage',
  'fees.manage',
  'reports.totals',
  'audit.read',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  super_admin: PLATFORM_PERMISSIONS,
  verifier: [
    'applications.read',
    'applications.decide',
    'profilechanges.decide',
    'providers.read',
    'providers.suspend',
    'providers.hide',
    'reports.totals',
  ],
  moderator: ['reviews.moderate', 'providers.read', 'reports.totals'],
  dispatcher: ['orders.read', 'orders.assign', 'providers.read', 'pii.address', 'reports.totals'],
  delivery: ['orders.deliver', 'pii.phone', 'pii.address'],
  support: [
    'orders.read',
    'orders.cancel',
    'disputes.resolve',
    'pii.phone',
    'pii.address',
    'providers.read',
    'providers.hide',
    'reports.totals',
  ],
  finance: [
    'payments.read',
    'settlements.manage',
    'cash.manage',
    'fees.manage',
    'reports.totals',
    'audit.read',
  ],
  analyst: ['reports.totals'],
};

/** The legacy single `admin` value counts as `super_admin`. */
export function normalizePlatformRoles(roles: readonly string[]): PlatformRole[] {
  const out = new Set<PlatformRole>();
  for (const r of roles) {
    const role = r === 'admin' ? 'super_admin' : r;
    if ((PLATFORM_ROLES as readonly string[]).includes(role)) out.add(role as PlatformRole);
  }
  return [...out];
}

export function platformPermissionsFor(roles: readonly string[]): PlatformPermission[] {
  const out = new Set<PlatformPermission>();
  for (const role of normalizePlatformRoles(roles))
    for (const p of ROLE_PERMISSIONS[role]) out.add(p);
  return [...out];
}

export function hasPlatformPermission(
  roles: readonly string[],
  permission: PlatformPermission,
): boolean {
  return platformPermissionsFor(roles).includes(permission);
}

export const PlatformMeSchema = z.object({
  id: z.string(),
  name: z.string(),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
});
export type PlatformMe = z.infer<typeof PlatformMeSchema>;
