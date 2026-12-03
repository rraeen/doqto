import {
  hasPlatformPermission,
  normalizePlatformRoles,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLES,
  platformPermissionsFor,
  ROLE_PERMISSIONS,
} from './platform-roles';

describe('platform roles', () => {
  it('has 23 permissions and 8 roles', () => {
    expect(PLATFORM_PERMISSIONS).toHaveLength(23);
    expect(PLATFORM_ROLES).toHaveLength(8);
  });

  it.each([...PLATFORM_ROLES])('%s only lists known permissions', (role) => {
    expect(ROLE_PERMISSIONS[role].length).toBeGreaterThan(0);
    for (const p of ROLE_PERMISSIONS[role]) expect(PLATFORM_PERMISSIONS).toContain(p);
  });

  it('super_admin has every permission', () => {
    expect([...ROLE_PERMISSIONS.super_admin].sort()).toEqual([...PLATFORM_PERMISSIONS].sort());
  });

  it('delivery has exactly the three delivery permissions', () => {
    expect([...ROLE_PERMISSIONS.delivery].sort()).toEqual(
      ['orders.deliver', 'pii.address', 'pii.phone'].sort(),
    );
  });

  it('finance cannot see addresses or orders', () => {
    expect(ROLE_PERMISSIONS.finance).not.toContain('pii.address');
    expect(ROLE_PERMISSIONS.finance).not.toContain('orders.read');
  });

  it('analyst only has reports.totals', () => {
    expect([...ROLE_PERMISSIONS.analyst]).toEqual(['reports.totals']);
  });

  it('only super_admin manages the team and zones', () => {
    for (const role of PLATFORM_ROLES.filter((r) => r !== 'super_admin')) {
      expect(ROLE_PERMISSIONS[role]).not.toContain('team.manage');
      expect(ROLE_PERMISSIONS[role]).not.toContain('zones.manage');
    }
  });

  describe('normalizePlatformRoles', () => {
    it('maps legacy admin to super_admin', () => {
      expect(normalizePlatformRoles(['admin'])).toEqual(['super_admin']);
    });
    it('drops unknown values and dedupes', () => {
      expect(
        normalizePlatformRoles(['admin', 'super_admin', 'bogus', 'verifier', 'verifier', '']),
      ).toEqual(['super_admin', 'verifier']);
    });
    it('returns [] for nothing', () => {
      expect(normalizePlatformRoles([])).toEqual([]);
    });
  });

  describe('permissions', () => {
    it('unions across roles', () => {
      const perms = platformPermissionsFor(['verifier', 'moderator']);
      expect(perms).toEqual(expect.arrayContaining(['applications.decide', 'reviews.moderate']));
      expect(hasPlatformPermission(['verifier', 'moderator'], 'reviews.moderate')).toBe(true);
      expect(hasPlatformPermission(['verifier', 'moderator'], 'orders.read')).toBe(false);
      expect(new Set(perms).size).toBe(perms.length);
    });
    it('legacy admin has everything', () => {
      expect(platformPermissionsFor(['admin'])).toHaveLength(23);
    });
    it('unknown roles grant nothing', () => {
      expect(platformPermissionsFor(['nope'])).toEqual([]);
    });
  });
});
