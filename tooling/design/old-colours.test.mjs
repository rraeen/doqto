import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

// The old green theme, however it was written: hex, rgb(), rgba() or Tailwind's underscore form.
const OLD = [
  '#f0f4f0|#bcc7bc|#87d554|#087a08|#066306|#077007|#0b7a0b|#d2f3d2|#c1e6a3|#f1f9ea',
  'rgba?\\(\\s*(135[ ,_]+213[ ,_]+84|210[ ,_]+243[ ,_]+210|193[ ,_]+230[ ,_]+163|8[ ,_]+122[ ,_]+8)',
].join('|');

test('nothing in the apps still paints with the old green theme', () => {
  let found = '';
  try {
    found = execFileSync('git', ['grep', '-niE', OLD, '--', 'apps', 'packages'], {
      cwd: root,
      encoding: 'utf8',
    });
  } catch (err) {
    // `git grep` exits 1 when there is no match.
    if (err.status !== 1) throw err;
  }
  assert.equal(found, '');
});
