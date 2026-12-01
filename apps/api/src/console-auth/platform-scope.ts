/**
 * What a team member may see (ZN-03). A missing scope on the user object means the caller did not
 * load one (tests and old call sites): that stays unrestricted. The guard always sets a scope, and
 * a role that is not super admin with nothing assigned is an empty scoped list, which matches nothing.
 */
export interface ScopeView {
  mode: 'all' | 'scoped';
  zoneIds: readonly string[];
  shopUnitIds: readonly string[];
}

export interface ScopedUser {
  roles?: readonly string[];
  scope?: ScopeView | null;
}

export interface ZoneArea {
  id: string;
  city: string;
  pincodes: readonly string[];
}

export function unrestricted(user?: ScopedUser | null): boolean {
  if (!user?.scope) return true;
  if ((user.roles ?? []).includes('super_admin')) return true;
  return user.scope.mode !== 'scoped';
}

/** The zone whose PIN list contains this code, or null when the PIN is not in any zone (ZN-02). */
export function zoneIdForPincode(
  pin: string,
  zones: readonly { id: string; pincodes: readonly string[] }[],
): string | null {
  if (!pin) return null;
  return zones.find((z) => z.pincodes.includes(pin))?.id ?? null;
}

export function pinFrom(profile: Record<string, unknown> | null | undefined): string | null {
  const direct = profile?.pincode ?? profile?.pin;
  if (typeof direct === 'string' && /^[1-9]\d{5}$/.test(direct)) return direct;
  const found = /\b[1-9]\d{5}\b/.exec(JSON.stringify(profile ?? {}));
  return found?.[0] ?? null;
}

export function cityFrom(profile: Record<string, unknown> | null | undefined): string | null {
  const city = profile?.city;
  return typeof city === 'string' && city.trim() ? city.trim() : null;
}

/**
 * A row is in scope when its shop is named, or its PIN or city is one of the person's zones.
 * An empty scoped assignment matches nothing.
 */
export function matchesArea(
  user: ScopedUser | null | undefined,
  row: { unitId?: string | null; pincode?: string | null; city?: string | null },
  zones: readonly ZoneArea[],
): boolean {
  if (unrestricted(user)) return true;
  const scope = user!.scope!;
  if (scope.zoneIds.length === 0 && scope.shopUnitIds.length === 0) return false;
  if (row.unitId && scope.shopUnitIds.includes(row.unitId)) return true;
  const mine = zones.filter((z) => scope.zoneIds.includes(z.id));
  if (row.pincode && mine.some((z) => z.pincodes.includes(row.pincode!))) return true;
  const city = (row.city ?? '').trim().toLowerCase();
  if (city && mine.some((z) => z.city.trim().toLowerCase() === city)) return true;
  return false;
}
