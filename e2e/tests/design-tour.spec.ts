import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext } from '@playwright/test';

/**
 * Design tour: opens screens at phone, tablet and desktop widths in both languages, fails on
 * sideways scroll and saves a screenshot of each under `out/tour/`.
 */
const APPS = {
  web: process.env.JOURNEY_WEB_URL!,
  console: process.env.JOURNEY_CONSOLE_URL!,
};

const PATIENT_PHONE = '9000000001';
const DEMO_OTP = '123456';
// Not under `out/results`, which Playwright empties at the start of every run.
const SHOTS = fileURLToPath(new URL('../out/tour/', import.meta.url));

interface Route {
  app: keyof typeof APPS;
  path: string;
  signedIn: boolean;
}

const ROUTES: Route[] = [
  { app: 'web', path: '/', signedIn: false },
  { app: 'web', path: '/', signedIn: true },
  { app: 'web', path: '/search', signedIn: true },
  { app: 'web', path: '/appointments', signedIn: true },
  { app: 'web', path: '/records', signedIn: true },
  { app: 'web', path: '/labs', signedIn: true },
  { app: 'web', path: '/pharmacy', signedIn: true },
  { app: 'web', path: '/profile', signedIn: true },
];

const SIZES = [
  { width: 320, height: 700 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 900 },
];
const LANGUAGES = ['en', 'hi'] as const;

type Session = Awaited<ReturnType<BrowserContext['storageState']>>;
let patientSession: Session;

async function signInPatient(browser: Browser): Promise<Session> {
  const context = await browser.newContext({ baseURL: APPS.web });
  const page = await context.newPage();
  await page.goto('/login?next=/profile');
  await page.getByLabel('Mobile number').fill(PATIENT_PHONE);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Digit 1').pressSequentially(DEMO_OTP);
  await expect(page).toHaveURL(/\/profile/);
  const state = await context.storageState();
  await context.close();
  return state;
}

test.beforeAll(async ({ browser }) => {
  patientSession = await signInPatient(browser);
});

for (const size of SIZES) {
  for (const lang of LANGUAGES) {
    test(`screens fit at ${size.width}px in ${lang}`, async ({ browser }) => {
      const problems: string[] = [];
      for (const route of ROUTES) {
        const base = APPS[route.app];
        const context = await browser.newContext({
          baseURL: base,
          viewport: size,
          ...(route.signedIn ? { storageState: patientSession } : {}),
        });
        await context.addCookies([{ name: 'doqto_lang', value: lang, url: base }]);
        const page = await context.newPage();
        await page.goto(route.path, { waitUntil: 'networkidle' });
        const wider = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        const who = route.signedIn ? 'in' : 'out';
        const name = `${route.app}${route.path.replace(/\//g, '-')}-${who}-${size.width}-${lang}`;
        if (wider > 0) problems.push(`${name} scrolls sideways by ${wider}px`);
        await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
        // Refresh tokens rotate: keep the newest session for the next page.
        if (route.signedIn) patientSession = await context.storageState();
        await context.close();
      }
      expect(problems).toEqual([]);
    });
  }
}
