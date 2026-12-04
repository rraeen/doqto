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
  { app: 'web', path: '/lab-bookings', signedIn: true },
  { app: 'web', path: '/pharmacy/cart', signedIn: true },
  { app: 'web', path: '/pharmacy/orders', signedIn: true },
  { app: 'web', path: '/pharmacy/addresses', signedIn: true },
  { app: 'web', path: '/pharmacy/policies', signedIn: true },
  { app: 'web', path: '/profile', signedIn: true },
  { app: 'web', path: '/appointments/new', signedIn: true },
  { app: 'web', path: '/consult', signedIn: true },
  { app: 'web', path: '/notifications', signedIn: true },
  { app: 'web', path: '/saved', signedIn: true },
  { app: 'web', path: '/profile/edit', signedIn: true },
  { app: 'web', path: '/profile/settings', signedIn: true },
  { app: 'web', path: '/help', signedIn: true },
  { app: 'web', path: '/clinic', signedIn: true },
  { app: 'web', path: '/clinic/queue', signedIn: true },
  { app: 'web', path: '/clinic/schedule', signedIn: true },
  { app: 'web', path: '/clinic/more', signedIn: true },
  { app: 'web', path: '/clinic/clinics', signedIn: true },
  { app: 'web', path: '/clinic/profile', signedIn: true },
  { app: 'web', path: '/admin/doctors', signedIn: true },
  { app: 'web', path: '/admin/reviews', signedIn: true },
  { app: 'web', path: '/login', signedIn: false },
  { app: 'web', path: '/clinic/login', signedIn: false },
  { app: 'web', path: '/install', signedIn: false },
  { app: 'web', path: '/privacy', signedIn: false },
];

// The first test of a file also signs in; each opens every route.
test.setTimeout(360_000);

const SIZES = [
  { width: 320, height: 700 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 900 },
];
const LANGUAGES = ['en', 'hi'] as const;

/**
 * One signed-in context for the whole file. Refresh tokens rotate, and a copied session that reuses
 * an old one is signed out by the API.
 */
let patient: BrowserContext;

async function signInPatient(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: APPS.web });
  const page = await context.newPage();
  await page.goto('/login?next=/profile');
  await page.getByLabel('Mobile number').fill(PATIENT_PHONE);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Digit 1').pressSequentially(DEMO_OTP);
  // The sign-in page's own address contains 'next=/profile', so match the whole URL.
  await expect(page).toHaveURL(`${APPS.web}/profile`);
  await page.close();
  return context;
}

/** A page in the patient's context or a new visitor's, at one size and language. */
async function open(
  browser: Browser,
  route: Pick<Route, 'app' | 'signedIn'>,
  size: { width: number; height: number },
  lang: string,
) {
  const base = APPS[route.app];
  const context = route.signedIn ? patient : await browser.newContext({ baseURL: base });
  await context.addCookies([{ name: 'doqto_lang', value: lang, url: base }]);
  const page = await context.newPage();
  await page.setViewportSize(size);
  const close = () => (route.signedIn ? page.close() : context.close());
  return { page, close };
}

test.beforeAll(async ({ browser }) => {
  patient = await signInPatient(browser);
});

test.afterAll(async () => {
  await patient?.close();
});

for (const size of SIZES) {
  for (const lang of LANGUAGES) {
    test(`screens fit at ${size.width}px in ${lang}`, async ({ browser }) => {
      const problems: string[] = [];
      for (const route of ROUTES) {
        const { page, close } = await open(browser, route, size, lang);
        await page.goto(route.path, { waitUntil: 'networkidle' });
        if (route.signedIn) expect(page.url(), route.path).not.toContain('/login');
        const wider = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        const who = route.signedIn ? 'in' : 'out';
        const name = `${route.app}${route.path.replace(/\//g, '-')}-${who}-${size.width}-${lang}`;
        if (wider > 0) problems.push(`${name} scrolls sideways by ${wider}px`);
        await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
        await close();
      }
      expect(problems).toEqual([]);
    });
  }
}

for (const lang of LANGUAGES) {
  test(`the phone bar fits and hides nothing at 320px in ${lang}`, async ({ browser }) => {
    const size = { width: 320, height: 640 };
    const { page, close } = await open(browser, { app: 'web', signedIn: true }, size, lang);
    await page.goto('/search', { waitUntil: 'networkidle' });
    const doctor = await page.locator('a[href^="/d/"]').first().getAttribute('href');
    expect(doctor, 'the demo search lists a doctor').toBeTruthy();
    for (const route of ['/appointments', '/profile', doctor!]) {
      await page.goto(route, { waitUntil: 'networkidle' });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const found = await page.evaluate(() => {
        const dock = document.querySelector('ul.nav-dock');
        if (!dock) return null;
        const bar = dock.getBoundingClientRect();
        const links = [...dock.querySelectorAll('a')].map((a) => a.getBoundingClientRect());
        const controls = [...document.querySelectorAll('main button, main a')].filter(
          (el) => el.getClientRects().length > 0,
        );
        const last = controls.at(-1)?.getBoundingClientRect();
        return {
          outside: links.filter((r) => r.left < bar.left - 1 || r.right > bar.right + 1).length,
          small: links.filter((r) => r.height < 44 || r.width < 44).length,
          covered: Boolean(last && last.bottom > bar.top && last.top < bar.bottom),
        };
      });
      expect(found, route).toEqual({ outside: 0, small: 0, covered: false });
      await page.screenshot({
        path: path.join(SHOTS, `bar${route.replace(/\//g, '-')}-${lang}.png`),
      });
    }
    await close();
  });
}

test('a printed page is plain: white paper, no halos, no shadows', async ({ browser }) => {
  const { page, close } = await open(browser, { app: 'web', signedIn: true }, SIZES[3]!, 'en');
  await page.goto('/pharmacy/orders', { waitUntil: 'networkidle' });
  await page.emulateMedia({ media: 'print' });
  const found = await page.evaluate(() => ({
    paper: getComputedStyle(document.body).backgroundColor,
    halo: getComputedStyle(document.body, '::before').display,
    shadows: [...document.querySelectorAll('main *')].filter(
      (el) => getComputedStyle(el).boxShadow !== 'none',
    ).length,
  }));
  expect(found).toEqual({ paper: 'rgb(255, 255, 255)', halo: 'none', shadows: 0 });
  await close();
});

// The demo account of `apps/api/src/scripts/seed-demo-account.ts`.
const OWNER = { identifier: 'arjun.mehta@doqto.test', password: 'DemoArjun2026' };
const CONSOLE_ROUTES = [
  '/doctor',
  '/doctor/appointments',
  '/doctor/profile',
  '/services',
  '/lab',
  '/lab/bookings',
  '/lab/catalogue',
  '/pharmacy',
  '/pharmacy/orders',
  '/pharmacy/products',
];

for (const size of [SIZES[0]!, SIZES[3]!]) {
  test(`console screens fit at ${size.width}px`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: APPS.console, viewport: size });
    const page = await context.newPage();
    const problems: string[] = [];
    const look = async (route: string, who: string) => {
      await page.goto(route, { waitUntil: 'networkidle' });
      if (who === 'in') expect(page.url(), route).not.toContain('/login');
      const wider = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      const name = `console${route.replace(/\//g, '-')}-${who}-${size.width}`;
      if (wider > 0) {
        // Name the outermost things that stick out, so the failure says what to fix.
        const culprits = await page.evaluate(() =>
          [...document.querySelectorAll('body *')]
            .filter((el) => {
              const over = el.getBoundingClientRect().right > window.innerWidth + 1;
              const parent = el.parentElement!.getBoundingClientRect().right;
              return over && parent <= window.innerWidth + 1;
            })
            .slice(0, 3)
            .map((el) => `<${el.tagName.toLowerCase()} class="${el.getAttribute('class')}">`),
        );
        problems.push(`${name} scrolls sideways by ${wider}px: ${culprits.join(' ')}`);
      }
      await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
    };
    await look('/', 'out');
    await look('/register', 'out');
    await look('/login', 'out');
    await page.getByLabel('Phone, email or username').fill(OWNER.identifier);
    await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    for (const route of CONSOLE_ROUTES) await look(route, 'in');
    await context.close();
    expect(problems).toEqual([]);
  });
}

test('a dropdown on the registration form opens downwards and in the theme', async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: APPS.console,
    viewport: { width: 1280, height: 720 },
  });
  const person = { identifier: 'tour.doctor@doqto.test', password: 'Tour2026pass' };
  const made = await context.request.post('/api/v1/console/auth/register', {
    data: { name: 'Tour Doctor', ...person, language: 'en' },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  const verified = await context.request.post('/api/v1/console/auth/verify', {
    data: { identifier: person.identifier, code: DEMO_OTP },
  });
  expect(verified.ok(), await verified.text()).toBeTruthy();

  const page = await context.newPage();
  await page.goto('/apply', { waitUntil: 'networkidle' });
  await page.locator('label:has(input[type=checkbox])').first().click();
  const select = page.locator('select').first();
  // Put the field low on the screen, where the system list used to flip upwards.
  await select.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.evaluate(() => window.scrollBy(0, 220));
  await select.click();
  await page.screenshot({ path: path.join(SHOTS, 'console-apply-dropdown.png') });
  const found = await select.evaluate((el: HTMLSelectElement) => {
    const field = el.getBoundingClientRect();
    const first = el.options[0]!.getBoundingClientRect();
    return {
      themed: getComputedStyle(el).appearance,
      shown: first.height > 0,
      below: first.top >= field.bottom - 1,
    };
  });
  expect(found).toEqual({ themed: 'base-select', shown: true, below: true });
  // Choosing from the list still fills the field.
  await page.keyboard.press('Escape');
  const value = await select.evaluate((el: HTMLSelectElement) => el.options[1]!.value);
  await select.selectOption(value);
  await expect(select).toHaveValue(value);
  await context.close();
});

test('an outline button keeps its raised shadow and its edge', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: APPS.web, viewport: SIZES[3] });
  const page = await context.newPage();
  await page.goto('/', { waitUntil: 'networkidle' });
  const shadow = await page
    .locator('a[href="#how"].rounded-full')
    .first()
    .evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow, 'the soft drop shadow').toContain('4px 5px 11px -2px');
  expect(shadow, 'the violet edge').toContain('0px 0px 0px 1px inset');
  await context.close();
});

test('phones keep their own picker for dropdowns', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: APPS.web,
    viewport: SIZES[1],
    hasTouch: true,
    isMobile: true,
  });
  await context.addCookies(await patient.cookies());
  const page = await context.newPage();
  await page.goto('/search', { waitUntil: 'networkidle' });
  const appearance = await page
    .locator('select')
    .first()
    .evaluate((el) => getComputedStyle(el).appearance);
  expect(appearance).not.toBe('base-select');
  await context.close();
});

test('a themed list stays on a narrow screen, and Escape closes only the list', async ({
  browser,
}) => {
  const { page, close } = await open(browser, { app: 'web', signedIn: true }, SIZES[0]!, 'hi');
  await page.goto('/records', { waitUntil: 'networkidle' });
  // "Add report" opens a sheet with dropdowns in it.
  await page.locator('main button:has(svg.lucide-plus)').first().click();
  const dialog = page.getByRole('dialog');
  const select = dialog.locator('select').first();
  // A label as long as the longest Hindi ones, to prove a long option cannot run off the screen.
  await select.evaluate((el: HTMLSelectElement) => {
    el.options[0]!.textContent = 'बहुत लंबा विकल्प '.repeat(5);
  });
  await select.click();
  const right = await select.evaluate((el: HTMLSelectElement) =>
    Math.max(...[...el.options].map((o) => o.getBoundingClientRect().right)),
  );
  expect(right).toBeLessThanOrEqual(SIZES[0]!.width);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(await select.evaluate((el) => el.matches(':open'))).toBe(false);
  // With the list shut, Escape closes the sheet as before.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await close();
});

for (const lang of LANGUAGES) {
  test(`the top bar links fit inside the bar from tablet to laptop in ${lang}`, async ({
    browser,
  }) => {
    const { page, close } = await open(browser, { app: 'web', signedIn: true }, SIZES[2]!, lang);
    await page.goto('/profile', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    for (const width of [768, 1024, 1280, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      const spare = await page.evaluate(() => {
        const list = document.querySelector('header nav ul')!;
        return list.closest('nav')!.parentElement!.clientWidth - list.scrollWidth;
      });
      expect(spare, `room left beside the links at ${width}px`).toBeGreaterThanOrEqual(0);
    }
    await close();
  });
}
