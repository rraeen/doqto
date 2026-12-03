// The redesign changes presentation only. This fails when the branch touched logic, wording or an
// existing test.  node tooling/design/feature-freeze.mjs <base-ref>
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const FROZEN = [/^apps\/api\//, /^packages\/(shared|i18n)\//, /\/src\/i18n\//, /\/src\/lib\/api/];
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** `diff` is the output of `git diff --name-status`; returns the lines that break the freeze. */
export function violations(diff) {
  return diff
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const [status, ...paths] = line.split('\t');
      if (paths.some((p) => FROZEN.some((rule) => rule.test(p)))) return true;
      return status !== 'A' && paths.some((p) => TEST_FILE.test(p));
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2];
  if (!base) {
    console.error('Usage: node tooling/design/feature-freeze.mjs <base-ref>');
    process.exit(2);
  }
  const bad = violations(
    execFileSync('git', ['diff', '--name-status', base], { encoding: 'utf8' }),
  );
  if (bad.length) {
    console.error(`Not presentation-only:\n${bad.join('\n')}`);
    process.exit(1);
  }
  console.log('Feature freeze holds.');
}
