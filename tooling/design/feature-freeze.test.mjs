import assert from 'node:assert/strict';
import { test } from 'node:test';
import { violations } from './feature-freeze.mjs';

test('presentation changes and new tests are allowed', () => {
  const diff = [
    'M\tpackages/ui/src/theme.css',
    'M\tapps/web/src/components/home/home-dashboard.tsx',
    'A\tapps/web/src/components/shell/bottom-nav.test.tsx',
    'A\te2e/tests/design-tour.spec.ts',
  ].join('\n');
  assert.deepEqual(violations(diff), []);
});

test('logic, wording and existing tests are refused', () => {
  const diff = [
    'M\tapps/api/src/app.module.ts',
    'M\tpackages/shared/src/index.ts',
    'M\tapps/web/src/i18n/messages/en.ts',
    'M\tapps/console/src/lib/api/admin-settings.ts',
    'M\tapps/web/src/components/ui/load-error.test.tsx',
    'D\te2e/tests/lab-journey.spec.ts',
    'R100\tapps/web/src/a.test.tsx\tapps/web/src/b.test.tsx',
  ].join('\n');
  assert.equal(violations(diff).length, 7);
});
