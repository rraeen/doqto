import { describe, expect, it } from 'vitest';
import { PRIVATE_PATHS, PUBLIC_PATHS, robotsFor, sitemapFor } from './seo';

const SITE = 'https://www.example.test';

describe('robots', () => {
  it('a live site lets doctor pages be found, keeps patient and staff pages out, and names the sitemap', () => {
    const robots = robotsFor(SITE, false);
    const rule = Array.isArray(robots.rules) ? robots.rules[0]! : robots.rules;
    expect(rule.allow).toEqual(['/', '/d/', '/labs']);
    for (const path of ['/appointments', '/records', '/saved', '/profile', '/admin', '/clinic']) {
      expect(rule.disallow).toContain(path);
    }
    expect(robots.sitemap).toBe(`${SITE}/sitemap.xml`);
  });

  it('a demo or staging site allows nothing, on any domain', () => {
    expect(robotsFor(SITE, true)).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });

  it('no public page is also marked private', () => {
    for (const p of PUBLIC_PATHS) {
      expect(PRIVATE_PATHS.some((x) => x !== '/' && p.startsWith(x))).toBe(false);
    }
  });
});

describe('sitemap', () => {
  it('lists the public pages and every listed doctor once', () => {
    const urls = sitemapFor(SITE, ['dr-a-agra', 'dr-b-bareilly', 'dr-a-agra'], false).map(
      (e) => e.url,
    );
    expect(urls).toEqual([
      SITE,
      `${SITE}/labs`,
      `${SITE}/privacy`,
      `${SITE}/transparency`,
      `${SITE}/install`,
      `${SITE}/d/dr-a-agra`,
      `${SITE}/d/dr-b-bareilly`,
    ]);
  });

  it('never lists a private page', () => {
    const urls = sitemapFor(SITE, ['x-y'], false).map((e) => e.url);
    for (const p of PRIVATE_PATHS)
      expect(urls.some((u) => u.startsWith(`${SITE}${p}`))).toBe(false);
  });

  it('escapes a slug so it cannot change the address', () => {
    expect(sitemapFor(SITE, ['a/b?c#d'], false).at(-1)!.url).toBe(`${SITE}/d/a%2Fb%3Fc%23d`);
  });

  it('lists each hospital and clinic page after the doctors', () => {
    const urls = sitemapFor(SITE, ['dr-a'], false, ['sunrise-hospital-agra']).map((e) => e.url);
    expect(urls.slice(-2)).toEqual([`${SITE}/d/dr-a`, `${SITE}/places/sunrise-hospital-agra`]);
  });

  it('a demo site lists nothing', () => {
    expect(sitemapFor(SITE, ['dr-a'], true)).toEqual([]);
  });
});
