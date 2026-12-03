import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

/**
 * AD-08: the admin console in a real browser against the demo stack. A super admin sets up and
 * signs in with an authenticator, invites a zone-limited person and a delivery person, uses the
 * safe actions (suspend and restore, cancel a booking, save a setting) and then opens every admin
 * screen at desktop and phone width, failing on console errors, API errors and sideways scroll.
 * Screenshots and `results.json` go to JOURNEY_SHOTS_DIR, outside the repository.
 */
const WEB = process.env.JOURNEY_WEB_URL!;
const CONSOLE = process.env.JOURNEY_CONSOLE_URL!;
const SHOTS = process.env.JOURNEY_SHOTS_DIR || path.join(os.tmpdir(), 'doqto-admin-shots');

// `stack.mjs` gives this account to the API as ADMIN_EMAIL and ADMIN_PASSWORD.
const ADMIN = { identifier: 'journey.admin@doqto.test', password: 'JourneyAdmin2026' };
const OWNER = { identifier: 'arjun.mehta@doqto.test', password: 'DemoArjun2026' };
const ZONED = {
  name: 'Delhi Support',
  identifier: 'delhi.support@doqto.test',
  password: 'Zoned2026pass',
};
const RIDER = {
  name: 'Journey Rider',
  identifier: 'journey.rider@doqto.test',
  password: 'Rider2026pass',
};
const DELHI_DOCTOR = {
  name: 'Dr. Delhi Journey',
  identifier: 'delhi.doctor@doqto.test',
  password: 'Delhi2026pass',
};
const HOME_DOCTOR = 'Dr. Arjun Mehta';
const PATIENT_PHONE = '+919000000002';
const PATIENT_NAME = 'Meena Journey';
const DEMO_OTP = '123456';

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 360, height: 780 };

/* The API answers are read loosely here: this is a browser test, not a contract test. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const api = (p: string) => `/api/v1${p}`;

async function ok(res: APIResponse): Promise<Json> {
  const text = await res.text();
  expect(res.ok(), `${res.status()} ${res.url()} ${text}`).toBeTruthy();
  return (text ? JSON.parse(text) : {}) as Json;
}

const get = async (r: APIRequestContext, p: string) => ok(await r.get(api(p)));
const post = async (
  r: APIRequestContext,
  p: string,
  data: Json = {},
  headers?: Record<string, string>,
) => ok(await r.post(api(p), { data, headers }));

/** The six digits an authenticator app would show now (RFC 6238, SHA-1, 30 seconds). */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Everything that went wrong on a page since the list was last emptied. */
function watch(page: Page): string[] {
  const found: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') found.push(`console: ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => found.push(`page error: ${e.message.slice(0, 300)}`));
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/') && r.status() >= 400) {
      found.push(`api ${r.status()} ${r.request().method()} ${url.pathname}${url.search}`);
    }
  });
  return found;
}

async function newPage(browser: Browser, viewport = DESKTOP) {
  const context = await browser.newContext({ baseURL: CONSOLE, viewport });
  return { context, page: await context.newPage() };
}

async function fillSignIn(page: Page, person: { identifier: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Phone, email or username').fill(person.identifier);
  await page.getByLabel('Password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Waits for the screen to settle: nothing on the wire and nothing still saying "Loading". */
async function settled(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0);
}

/** Parts that stick out past the right edge and are not inside a box that scrolls or clips. */
function overflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const boxed = (el: Element) => {
      for (let p = el.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      }
      return false;
    };
    const out = [...document.querySelectorAll('main *')]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.right > width + 1 && !boxed(el);
      })
      .slice(0, 4)
      .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 60)}"`);
    const extra = document.documentElement.scrollWidth - width;
    return extra > 1 ? [`page scrolls sideways by ${extra}px`, ...out] : out;
  });
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

test.describe.configure({ mode: 'serial' });

test.describe('the admin console', () => {
  let adminContext: BrowserContext;
  let admin: Page;
  let adminProblems: string[];
  const ids: Record<string, string> = {};
  const notes: string[] = [];

  test.beforeAll(async ({ browser }) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    ({ context: adminContext, page: admin } = await newPage(browser));
    adminProblems = watch(admin);
  });

  test.afterAll(async () => {
    await adminContext?.close();
  });

  test('a super admin sets up an authenticator and signs in with it', async () => {
    await fillSignIn(admin, ADMIN);
    await expect(admin).toHaveURL(/\/admin\/authenticator$/);
    await admin
      .getByRole('main')
      .getByRole('button', { name: /authenticator/i })
      .click();
    const secret = (await admin.locator('p > span.font-mono').innerText()).trim();
    await shot(admin, 'authenticator-setup-desktop');
    await admin.setViewportSize(PHONE);
    expect.soft(await overflow(admin), 'authenticator setup at phone width').toEqual([]);
    await shot(admin, 'authenticator-setup-phone');
    await admin.setViewportSize(DESKTOP);
    await admin.getByRole('main').getByRole('textbox').fill(totp(secret));
    await admin
      .getByRole('main')
      .getByRole('button', { name: /turn on/i })
      .click();
    await expect(admin).toHaveURL(/\/admin$/);

    await admin.getByRole('button', { name: 'Sign out' }).click();
    await expect(admin).toHaveURL(/\/login/);

    // The password alone is no longer enough, and a wrong code is refused.
    await fillSignIn(admin, ADMIN);
    const code = admin.getByLabel(/code/i);
    await expect(code).toBeVisible();
    await code.fill(totp(secret) === '000000' ? '111111' : '000000');
    await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(admin.locator('p[role="alert"]')).toBeVisible();
    await shot(admin, 'login-wrong-code-desktop');
    await expect(admin).toHaveURL(/\/login/);
    await code.fill(totp(secret));
    await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(admin).toHaveURL(/\/admin$/);
  });

  test('data for the screens: zones, a second city, bookings and orders', async () => {
    const staff = admin.request;
    const zone = async (name: string, city: string, pincode: string) =>
      (await post(staff, '/platform/zones', { name, city, pincodes: [pincode], active: true }))
        .id as string;
    await zone('Bareilly Civil Lines', 'Bareilly', '243001');
    await zone('Delhi Central', 'New Delhi', '110001');

    // A doctor in another city, applied and approved like any other.
    const newcomer = await request.newContext({ baseURL: CONSOLE });
    await post(newcomer, '/console/auth/register', DELHI_DOCTOR);
    await post(newcomer, '/console/auth/verify', {
      identifier: DELHI_DOCTOR.identifier,
      code: DEMO_OTP,
    });
    await post(newcomer, '/console/applications', {
      applications: [
        {
          kind: 'doctor',
          profile: {
            displayName: DELHI_DOCTOR.name,
            specialty: 'general_physician',
            qualifications: 'MBBS',
            registrationNumber: 'DMC-DEMO-777',
            registrationCouncil: 'Delhi Medical Council',
            registrationYear: 2012,
            experienceYears: 10,
            city: 'New Delhi',
            state: 'Delhi',
            pincode: '110001',
            address: '1 Connaught Place, New Delhi 110001',
            consultationFeeRupees: 600,
          },
        },
      ],
    });
    await newcomer.dispose();
    const pending = await get(staff, '/platform/applications?status=pending');
    for (const item of pending.items as Json[]) {
      await post(staff, `/platform/applications/${item.id}/decision`, { decision: 'approve' });
    }

    // A patient books the doctor twice.
    const patient = await request.newContext({ baseURL: WEB });
    await post(patient, '/auth/otp/request', { phone: PATIENT_PHONE });
    await post(patient, '/auth/otp/verify', { phone: PATIENT_PHONE, code: DEMO_OTP });
    const found = await get(patient, '/doctors?q=Arjun%20Mehta');
    const doctor = await get(patient, `/doctors/${found.items[0].id}`);
    ids.doctor = doctor.id;
    const clinicId: string = doctor.clinics[0].id ?? doctor.clinics[0].clinicId;
    const istDay = (ahead: number) =>
      new Date(Date.now() + ahead * 86_400_000 + 19_800_000).toISOString().slice(0, 10);
    const slots: Json[] = [];
    for (let ahead = 1; slots.length < 2 && ahead < 6; ahead++) {
      const day = await get(
        patient,
        `/doctors/${ids.doctor}/slots?clinicId=${clinicId}&date=${istDay(ahead)}`,
      );
      if (day.slots.length) slots.push(day.slots[0]);
    }
    for (const slot of slots) {
      const held = await post(
        patient,
        '/appointments',
        {
          doctorId: ids.doctor,
          clinicId,
          slotStart: slot.start,
          patientName: PATIENT_NAME,
          patientPhone: PATIENT_PHONE,
        },
        { 'Idempotency-Key': `journey-admin-${slot.start}` },
      );
      await post(patient, '/payments/demo-pay', { appointmentId: held.appointment.id });
      ids.appointment ??= held.appointment.id;
    }

    const owner = await request.newContext({ baseURL: CONSOLE });
    const session = await post(owner, '/console/auth/login', OWNER);
    const unit = (kind: string): string =>
      (session.account.workspaces as Json[]).find((w) => w.kind === kind)!.id;
    ids.lab = unit('lab');
    ids.shop = unit('pharmacy');

    // One lab booking taken to a report, with a problem reported on it, and one still waiting.
    const labs = await get(patient, '/labs');
    const slug: string = (labs.items as Json[]).find((l) => l.name === 'Arjun Diagnostics')!.slug;
    const profile = await get(patient, `/labs/${slug}`);
    const tests: Json[] = profile.catalogue.tests;
    const bookTest = () =>
      post(patient, `/labs/${slug}/bookings`, {
        testIds: [tests[0]!.id],
        patientName: PATIENT_NAME,
        mode: 'lab',
        date: istDay(1),
        window: 'morning',
        recordsConsent: true,
      });
    const done = await bookTest();
    const doneId: string = done.id ?? done.booking.id;
    const base = `/console/workspaces/${ids.lab}/lab/bookings/${doneId}`;
    await post(owner, `${base}/decision`, { decision: 'accept' });
    await post(owner, `${base}/progress`, { step: 'collected' });
    await post(owner, `${base}/progress`, { step: 'processing' });
    await ok(
      await owner.put(api(`${base}/report`), {
        multipart: {
          file: {
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF\n'),
          },
        },
      }),
    );
    await post(owner, `${base}/progress`, { step: 'completed' });
    await post(patient, `/me/lab-bookings/${doneId}/problems`, { kind: 'late_sample' });
    await bookTest();

    // A medicine order, packed and waiting for Doqto delivery. The shop is opened all day first,
    // so that the check works at any hour.
    const shopBase = `/console/workspaces/${ids.shop}/pharmacy`;
    const shopView = await get(owner, `${shopBase}/shop`);
    const current: Json = shopView.shop ?? shopView;
    const keys = [
      'name',
      'logoUrl',
      'phone',
      'about',
      'addressLine',
      'area',
      'city',
      'state',
      'pincode',
      'location',
      'gstNumber',
      'delivery',
      'pickupEnabled',
      'codEnabled',
    ];
    await ok(
      await owner.put(api(`${shopBase}/shop`), {
        data: {
          ...Object.fromEntries(keys.filter((k) => k in current).map((k) => [k, current[k]])),
          hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' })),
        },
      }),
    );
    const address = await post(patient, '/me/addresses', {
      label: 'Home',
      name: PATIENT_NAME,
      phone: PATIENT_PHONE,
      line1: '22 Rajendra Nagar, Civil Lines',
      city: 'Bareilly',
      state: 'Uttar Pradesh',
      pincode: '243001',
      location: { type: 'Point', coordinates: [79.4338, 28.3702] },
      isDefault: true,
    });
    const products = await get(owner, `${shopBase}/products?q=Paracetamol`);
    const cart = await post(patient, '/me/pharmacy-cart/items', {
      productId: products.items[0].id,
      qty: 6,
    });
    const placed = await post(
      patient,
      '/me/pharmacy-orders',
      {
        fulfilment: 'delivery',
        addressId: address.id ?? address.address.id,
        phone: PATIENT_PHONE,
        paymentMethod: 'cod',
        expectedTotalPaise: cart.bill.totalPaise,
      },
      { 'Idempotency-Key': 'journey-admin-order-1' },
    );
    ids.order = placed.order.id;
    ids.orderNumber = placed.order.orderNumber ?? placed.order.number;
    for (const step of ['accept', 'pack', 'dispatch']) {
      await post(owner, `${shopBase}/orders/${ids.order}/${step}`);
    }
    await patient.dispose();
    await owner.dispose();
  });

  /** Invites someone on the Team screen; they accept on a phone with a name and a password. */
  async function join(browser: Browser, person: typeof ZONED, role: string, zoneName: string) {
    await admin.goto('/admin/team');
    await settled(admin);
    const form = admin.getByRole('main').locator('form').first();
    await form.locator('input[autocomplete="off"]').fill(person.identifier);
    await form.getByRole('checkbox', { name: role, exact: true }).check();
    await form.getByRole('radio').nth(1).check();
    await form.getByRole('checkbox', { name: zoneName }).check();
    await form.locator('button[type="submit"]').click();
    const link = admin.locator('input[readonly]');
    await expect(link).toHaveValue(/join-team\?token=/);
    const invited = await link.inputValue();

    const joiner = await newPage(browser, PHONE);
    const problems = watch(joiner.page);
    await joiner.page.goto(invited);
    await expect(joiner.page.locator('form')).toContainText(role);
    expect.soft(await overflow(joiner.page), 'join page at phone width').toEqual([]);
    await shot(joiner.page, `join-${role}-phone`);
    const boxes = joiner.page.locator('form input');
    await boxes.nth(0).fill(person.name);
    await boxes.nth(1).fill(person.password);
    await joiner.page.locator('form button[type="submit"]').click();
    await expect(joiner.page).toHaveURL(/\/login/);
    expect.soft(problems, `errors while joining as ${role}`).toEqual([]);
    await joiner.context.close();
  }

  test('team invites are accepted with a name and a password', async ({ browser }) => {
    adminProblems.length = 0;
    await join(browser, ZONED, 'support', 'Delhi Central');
    await join(browser, RIDER, 'delivery', 'Bareilly Civil Lines');
    await admin.reload();
    await settled(admin);
    await expect(admin.getByRole('main').getByText(ZONED.name)).toBeVisible();
    await expect(admin.getByRole('main').getByText(RIDER.name)).toBeVisible();
    expect.soft(adminProblems, 'errors on the team screen').toEqual([]);
  });

  test('a person limited to a zone sees only that zone', async ({ browser }) => {
    const { context, page } = await newPage(browser);
    const problems = watch(page);
    await fillSignIn(page, ZONED);
    await expect(page).not.toHaveURL(/\/login/);
    await settled(page);
    notes.push(`zone-limited support person lands on ${new URL(page.url()).pathname}`);
    problems.length = 0;
    await page.goto('/admin/doctors');
    await settled(page);
    await expect(page.getByRole('link', { name: DELHI_DOCTOR.name })).toBeVisible();
    await expect(page.getByRole('main').getByText(HOME_DOCTOR)).toHaveCount(0);
    await shot(page, 'zoned-doctors-desktop');
    for (const screen of ['/admin', '/admin/clinics', '/admin/bookings', '/admin/lab-bookings']) {
      await page.goto(screen);
      await settled(page);
      await expect
        .soft(page.getByRole('main').getByText(/Arjun/), `${screen} shows another zone`)
        .toHaveCount(0);
      await shot(page, `zoned${screen.replaceAll('/', '-')}-desktop`);
    }
    expect.soft(problems, 'errors on the zone-limited screens').toEqual([]);

    // The API holds the line, not only the list.
    const mine = await get(page.request, '/platform/doctors');
    expect((mine.items as Json[]).map((d) => d.name)).toEqual([DELHI_DOCTOR.name]);
    const totals = await get(page.request, '/platform/reports/providers');
    expect(totals.doctors.total).toBe(1);
    expect(totals.pharmacies.total).toBe(0);
    // The only orders are a Bareilly shop's: none of them is counted for Delhi.
    expect((await get(page.request, '/platform/reports/totals')).items).toEqual([]);
    for (const hidden of [`doctors/${ids.doctor}`, `bookings/${ids.appointment}`]) {
      expect((await page.request.get(api(`/platform/${hidden}`))).status(), hidden).toBe(404);
    }
    // A screen their role does not have.
    await page.goto('/admin/payments');
    await settled(page);
    await shot(page, 'zoned-payments-refused-desktop');
    await expect(page.getByRole('main')).toContainText(/do not have access|not allowed/i);
    await context.close();
  });

  test('a delivery person sees My deliveries on a phone', async ({ browser }) => {
    const riders = await get(
      admin.request,
      `/platform/pharmacy-orders/riders?orderNumber=${ids.orderNumber}`,
    );
    const rider = (riders.items as Json[]).find((r) => r.name === RIDER.name)!;
    await post(admin.request, '/platform/pharmacy-orders/assignments', {
      orderNumbers: [ids.orderNumber],
      accountId: rider.accountId ?? rider.id,
    });
    const { context, page } = await newPage(browser, PHONE);
    const problems = watch(page);
    await fillSignIn(page, RIDER);
    await expect(page).not.toHaveURL(/\/login/);
    await settled(page);
    await shot(page, 'rider-landing-phone');
    await expect(page).toHaveURL(/\/admin\/my-deliveries$/);
    problems.length = 0;
    await page.goto('/admin/my-deliveries');
    await settled(page);
    await expect(page.getByRole('main').getByText(ids.orderNumber!)).toBeVisible();
    expect.soft(await overflow(page), 'My deliveries at phone width').toEqual([]);
    await shot(page, 'rider-my-deliveries-phone');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await shot(page, 'rider-menu-phone');
    const links = await page
      .locator('a[href^="/admin"]:visible')
      .evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute('href')))]);
    expect.soft(links, 'the delivery menu').toEqual(['/admin/my-deliveries']);
    expect.soft(problems, 'errors on My deliveries').toEqual([]);
    expect((await page.request.get(api('/platform/doctors'))).status()).toBe(403);
    await context.close();
  });

  test('a doctor is suspended and restored with a reason', async () => {
    const state = async () => {
      const found = await get(admin.request, `/platform/doctors/${ids.doctor}`);
      const publicly = await ok(await admin.request.get(`${WEB}/api/v1/doctors?q=Arjun%20Mehta`));
      return { suspended: Boolean(found.suspension), publicly: publicly.items.length as number };
    };
    adminProblems.length = 0;
    await admin.goto(`/admin/doctors/${ids.doctor}`);
    await settled(admin);
    const main = admin.getByRole('main');
    for (const [verb, next, expected] of [
      ['Suspend', 'Restore', { suspended: true, publicly: 0 }],
      ['Restore', 'Suspend', { suspended: false, publicly: 1 }],
    ] as const) {
      await main.getByRole('button', { name: `${verb} ${HOME_DOCTOR}` }).click();
      await main.getByRole('textbox', { name: /reason/i }).fill(`AD-08 check: ${verb}`);
      await main.locator('form button[type="submit"]').last().click();
      await expect(main.getByRole('button', { name: `${next} ${HOME_DOCTOR}` })).toBeVisible();
      await expect.poll(state).toEqual(expected);
      await shot(admin, `doctor-after-${verb.toLowerCase()}-desktop`);
    }
    expect.soft(adminProblems, 'errors while suspending and restoring').toEqual([]);
  });

  test('an upcoming booking is cancelled and the fee refunded', async () => {
    adminProblems.length = 0;
    await admin.goto(`/admin/bookings/${ids.appointment}`);
    await settled(admin);
    const main = admin.getByRole('main');
    await main.getByRole('textbox').fill('AD-08 check: stuck booking');
    await main.locator('form button[type="submit"]').click();
    await expect(main.getByRole('status').filter({ hasText: /\w/ }).first()).toBeVisible();
    await settled(admin);
    await shot(admin, 'booking-cancelled-desktop');
    const after = await get(admin.request, `/platform/bookings/${ids.appointment}`);
    expect(after.status).toBe('cancelled_by_clinic');
    expect(after.payment.refund.amountPaise).toBe(after.payment.amountPaise);
    expect.soft(adminProblems, 'errors while cancelling').toEqual([]);
  });

  test('a platform setting is saved and kept in the history', async () => {
    adminProblems.length = 0;
    await admin.goto('/admin/settings');
    await settled(admin);
    const main = admin.getByRole('main');
    const phone = main.getByLabel(/support phone/i);
    await phone.fill('+919000000099');
    await main.getByLabel(/support email/i).fill('help.journey@doqto.test');
    await main
      .getByRole('textbox', { name: /reason/i })
      .first()
      .fill('AD-08 check: support contact');
    await main.getByRole('button', { name: /save/i }).first().click();
    await expect(main.getByRole('status').filter({ hasText: /saved/i })).toBeVisible();
    await admin.reload();
    await settled(admin);
    await expect(phone).toHaveValue('+919000000099');
    await expect(main.getByText('AD-08 check: support contact')).toBeVisible();
    await shot(admin, 'settings-saved-desktop');
    expect.soft(adminProblems, 'errors while saving settings').toEqual([]);
  });

  test('every admin screen loads cleanly at desktop and phone width', async () => {
    test.setTimeout(900_000);
    const staff = admin.request;
    const first = async (p: string): Promise<string | undefined> =>
      ((await get(staff, p)).items as Json[] | undefined)?.[0]?.id;
    const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    for (const kind of ['pharmacy', 'lab']) {
      const res = await staff.post(api(`/platform/${kind}-settlements/generate-all`), {
        data: { periodTo: today },
      });
      notes.push(`${kind} settlements run: ${res.status()} ${(await res.text()).slice(0, 120)}`);
    }
    const details: [string, string | undefined][] = [
      ['requests', await first('/platform/applications?status=verified')],
      ['doctors', ids.doctor],
      ['clinics', await first('/platform/clinics')],
      ['labs', ids.lab],
      ['pharmacies', ids.shop],
      ['bookings', ids.appointment],
      ['lab-bookings', await first('/platform/lab-bookings')],
      ['lab-problems', await first('/platform/lab-problems')],
      ['payments', await first('/platform/payments')],
      ['pharmacy-orders', ids.order],
      ['pharmacy-settlements', await first('/platform/pharmacy-settlements')],
      ['profile-changes', await first('/platform/profile-changes')],
      ['pharmacy-disputes', await first('/platform/pharmacy-disputes')],
    ];
    const screens = [
      '',
      'team',
      'requests',
      'profile-changes',
      'doctors',
      'clinics',
      'labs',
      'pharmacies',
      'zones',
      'bookings',
      'lab-bookings',
      'lab-problems',
      'lab-numbers',
      'reviews',
      'pharmacy-orders',
      'pharmacy-orders/sheet',
      'dispatch',
      'my-deliveries',
      'pharmacy-disputes',
      'payments',
      'pharmacy-settlements',
      'lab-fees',
      'lab-settlements',
      'pharmacy-cash',
      'pharmacy-delivery-fees',
      'notifications',
      'audit',
      'settings',
      'authenticator',
      `pharmacy-orders/sheet?ids=${ids.order}`,
      ...details.filter(([, id]) => id).map(([kind, id]) => `${kind}/${id}`),
    ];
    const skipped = details.filter(([, id]) => !id).map(([kind]) => `${kind} detail (no record)`);
    const results: { screen: string; width: string; heading: string[]; problems: string[] }[] = [];
    for (const [width, viewport] of [
      ['desktop', DESKTOP],
      ['phone', PHONE],
    ] as const) {
      await admin.setViewportSize(viewport);
      for (const screen of screens) {
        const url = screen ? `/admin/${screen}` : '/admin';
        const slug =
          screen
            .replace('?ids=', '-one-')
            .replace(/[a-f0-9]{24}/, 'detail')
            .replaceAll('/', '-') || 'dashboard';
        const problems: string[] = [];
        // Leaving a screen aborts its requests; only what the next one does is counted.
        await admin.goto('about:blank');
        adminProblems.length = 0;
        try {
          await admin.goto(url);
          await settled(admin);
          // A heading, or the way back on the print sheet with nothing chosen.
          const shown = admin.getByRole('main');
          await expect(shown.getByRole('heading').or(shown.getByRole('link')).first()).toBeVisible({
            timeout: 5_000,
          });
        } catch (error) {
          problems.push(`did not settle: ${(error as Error).message.split('\n')[0]}`);
        }
        const main = admin.getByRole('main');
        const alerts = await main.getByRole('alert').allInnerTexts();
        problems.push(...alerts.filter(Boolean).map((a) => `alert: ${a}`));
        const text = await main.innerText();
        if (/do not have access|not allowed to/i.test(text)) problems.push('refused');
        const raw = text.match(
          /\b(?:areas|common|nav|directory|dashboard|payments|notifications|platformSettings|doctorBookings|doctorDirectory|clinicDirectory|lab[A-Z]\w*)\.[a-z][a-zA-Z_.]+/g,
        );
        if (raw) problems.push(`untranslated: ${raw.slice(0, 5).join(', ')}`);
        problems.push(...(await overflow(admin)), ...adminProblems);
        await shot(admin, `${slug}-${width}`);
        results.push({
          screen: url,
          width,
          heading: await admin.locator('h1').allInnerTexts(),
          problems,
        });
      }
    }
    await admin.setViewportSize(DESKTOP);

    // The four provider cards and the lists behind them agree.
    const totals = await get(staff, '/platform/reports/providers');
    for (const kind of ['doctors', 'clinics']) {
      expect(totals[kind].total, kind).toBe((await get(staff, `/platform/${kind}`)).total);
    }
    await admin.goto('/admin');
    await settled(admin);
    for (const kind of ['doctors', 'clinics', 'labs', 'pharmacies']) {
      const card = admin.getByRole('main').locator(`a.group[href="/admin/${kind}"]`);
      await expect(card.locator('p.text-3xl')).toHaveText(String(totals[kind].total));
    }

    fs.writeFileSync(
      path.join(SHOTS, 'results.json'),
      JSON.stringify({ notes, skipped, totals, results }, null, 2),
    );
    const bad = results
      .filter((r) => r.problems.length)
      .map((r) => `${r.screen} (${r.width}): ${r.problems.join(' | ')}`);
    expect(bad).toEqual([]);
  });
});
