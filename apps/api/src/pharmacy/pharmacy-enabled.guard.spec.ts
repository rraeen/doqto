import { NotFoundException } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';
import { validateEnv } from '../config/env';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

const base = {
  MONGODB_URI: 'mongodb://localhost:27017',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  HASH_PEPPER: 'p'.repeat(16),
};
const demo = { ...base, PROVIDER_MODE: 'demo', MONGODB_DB_NAME: 'doqto_demo_local' };
const live = { ...base, PROVIDER_MODE: 'live', MONGODB_DB_NAME: 'doqto_live' };

function guardFor(raw: Record<string, unknown>): PharmacyEnabledGuard {
  const env = validateEnv(raw);
  const config = new AppConfig({
    get: (key: keyof typeof env) => env[key],
  } as never);
  return new PharmacyEnabledGuard(config);
}

describe('PHARMACY_ENABLED', () => {
  it('is off by default in live mode (startup config)', () => {
    expect(validateEnv(live).PHARMACY_ENABLED).toBeUndefined();
    expect(() => guardFor(live).canActivate()).toThrow(NotFoundException);
  });

  it('is on by default in demo mode', () => {
    expect(guardFor(demo).canActivate()).toBe(true);
  });

  it('can be switched explicitly in either mode', () => {
    expect(guardFor({ ...live, PHARMACY_ENABLED: 'true' }).canActivate()).toBe(true);
    expect(() => guardFor({ ...demo, PHARMACY_ENABLED: 'false' }).canActivate()).toThrow(
      NotFoundException,
    );
  });

  it('rejects a value that is not true or false', () => {
    expect(() => validateEnv({ ...demo, PHARMACY_ENABLED: 'yes' })).toThrow(/PHARMACY_ENABLED/);
  });
});
