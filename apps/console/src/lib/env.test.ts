import { describe, expect, it } from 'vitest';
import { pharmacyEnabledFrom } from './env';

describe('pharmacyEnabledFrom', () => {
  it('is off in live and on in demo when unset', () => {
    expect(pharmacyEnabledFrom(undefined, undefined)).toBe(false);
    expect(pharmacyEnabledFrom(undefined, 'false')).toBe(false);
    expect(pharmacyEnabledFrom(undefined, 'true')).toBe(true);
  });

  it('lets an explicit value win', () => {
    expect(pharmacyEnabledFrom('true', 'false')).toBe(true);
    expect(pharmacyEnabledFrom('false', 'true')).toBe(false);
  });
});
