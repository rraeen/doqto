import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../../packages/ui/src/theme.css', import.meta.url), 'utf8');
const tokens = Object.fromEntries(
  [...css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]),
);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const colour = (name) => {
  if (name.startsWith('#')) return name;
  assert.ok(tokens[name], `--color-${name} is a six-digit hex`);
  return tokens[name];
};

const PAIRS = [
  ['ink', 'canvas'],
  ['ink-muted', 'canvas'],
  ['brand-700', 'canvas'],
  ['brand-600', 'canvas'],
  ['#ffffff', 'brand-600'],
  ['ink', 'brand-500'],
  ['brand-700', 'brand-50'],
  ['success', 'success-bg'],
  ['warning', 'warning-bg'],
  ['danger', 'danger-bg'],
  ['info', 'info-bg'],
];

for (const [text, surface] of PAIRS) {
  test(`${text} reads on ${surface}`, () => {
    const found = ratio(colour(text), colour(surface));
    assert.ok(found >= 4.5, `${found.toFixed(2)} is under 4.5`);
  });
}

// Text also scrolls across the patient app's fixed halos, so it has to read on the strongest violet one.
const web = readFileSync(new URL('../../apps/web/src/app/globals.css', import.meta.url), 'utf8');
const halos = [
  ...web
    .split('body::before')[1]
    .split('@media')[0]
    .matchAll(/(#[0-9a-f]{6}) 0%/gi),
]
  .map((m) => m[1])
  // The pink one is lighter than every violet one.
  .filter((hex) => parseInt(hex.slice(5), 16) > parseInt(hex.slice(1, 3), 16));

for (const name of ['ink-muted', 'brand-600', 'accent-red']) {
  test(`${name} reads on the violet halos`, () => {
    assert.ok(halos.length >= 2, 'found the halo colours');
    const worst = Math.min(...halos.map((halo) => ratio(colour(name), halo)));
    assert.ok(worst >= 4.5, `${worst.toFixed(2)} is under 4.5`);
  });
}

test('the brand is violet and there is no dark theme', () => {
  assert.equal(colour('brand-600'), '#6d3be8');
  assert.doesNotMatch(css, /prefers-color-scheme/);
});
