// NEXT_PUBLIC_* values are inlined at build time, so each is read with a literal key.
export const env = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, ''),
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  consoleUrl: (process.env.NEXT_PUBLIC_CONSOLE_URL ?? 'http://localhost:3010').replace(/\/$/, ''),
  /** Pharmacy menu and pages (PH-02): `NEXT_PUBLIC_PHARMACY_ENABLED`, else on in demo and off in live. */
  pharmacyEnabled: pharmacyEnabledFrom(
    process.env.NEXT_PUBLIC_PHARMACY_ENABLED,
    process.env.NEXT_PUBLIC_DEMO_MODE,
  ),
} as const;

/** An explicit true or false wins; unset follows demo mode, so live stays off by default. */
export function pharmacyEnabledFrom(
  flag: string | undefined,
  demoMode: string | undefined,
): boolean {
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return demoMode === 'true';
}
