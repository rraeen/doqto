import { expect, request, test, type Browser, type Locator, type Page } from '@playwright/test';

/**
 * LB-29: the whole lab journey in a real browser against the demo stack. A patient books a test
 * (pay at the lab), the lab accepts, a collector collects, the staff upload a report and the
 * patient downloads it.
 */
const WEB = process.env.JOURNEY_WEB_URL!;
const CONSOLE = process.env.JOURNEY_CONSOLE_URL!;

// The demo account of `apps/api/src/scripts/seed-demo-account.ts` (docs/demo/demo-account.md).
const OWNER = { identifier: 'arjun.mehta@doqto.test', password: 'DemoArjun2026' };
const PATIENT_PHONE = '9000000001';
const DEMO_OTP = '123456';
const LAB = 'Arjun Diagnostics';
const TEST_NAME = 'Complete Blood Count';
const PATIENT_NAME = 'Ravi Journey';

const TEMPORARY = 'Temporary2026a';
const COLLECTOR = {
  name: 'Journey Collector',
  identifier: 'journey.collector',
  password: 'Collect2026xyz',
};
const REPORTER = {
  name: 'Journey Technician',
  identifier: 'journey.reports',
  password: 'Reports2026xyz',
};

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n' +
    '% Doqto browser journey report\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** The lab's owner gives two people their own logins: one only collects, one only does reports. */
async function createStaff() {
  const owner = await request.newContext({ baseURL: CONSOLE });
  const signedIn = await owner.post('/api/v1/console/auth/login', { data: OWNER });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  const { account } = (await signedIn.json()) as {
    account: { workspaces: { id: string; kind: string; status: string }[] };
  };
  const lab = account.workspaces.find((w) => w.kind === 'lab' && w.status === 'verified');
  expect(lab, 'the seeded account has a verified lab').toBeTruthy();

  for (const [person, permissions] of [
    [COLLECTOR, ['collection']],
    [REPORTER, ['reports']],
  ] as const) {
    const made = await owner.post(`/api/v1/console/workspaces/${lab!.id}/staff`, {
      data: { name: person.name, username: person.identifier, password: TEMPORARY, permissions },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
    // Replace the temporary password, as every new staff member must before anything else.
    const staff = await request.newContext({ baseURL: CONSOLE });
    const first = await staff.post('/api/v1/console/auth/login', {
      data: { identifier: person.identifier, password: TEMPORARY },
    });
    expect(first.ok(), await first.text()).toBeTruthy();
    const changed = await staff.post('/api/v1/console/auth/change-password', {
      data: { currentPassword: TEMPORARY, newPassword: person.password },
    });
    expect(changed.ok(), await changed.text()).toBeTruthy();
    await staff.dispose();
  }
  await owner.dispose();
}

/** A console user signs in, in a browser of their own. */
async function signInToConsole(
  browser: Browser,
  person: { identifier: string; password: string },
): Promise<Page> {
  const context = await browser.newContext({ baseURL: CONSOLE });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Phone, email or username').fill(person.identifier);
  await page.getByLabel('Password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** The one booking of this run on a console list, found by the code the patient was given. */
const bookingRow = (page: Page, code: string): Locator =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: code });

test('a lab booking goes from the patient’s request to the downloaded report', async ({
  browser,
}) => {
  await createStaff();
  const patientContext = await browser.newContext({ baseURL: WEB, acceptDownloads: true });
  const patient = await patientContext.newPage();
  let code = '';
  let bookingPath = '';

  await test.step('the patient signs in and books a test, to pay at the lab', async () => {
    await patient.goto('/labs');
    await patient
      .getByRole('listitem')
      .filter({ hasText: LAB })
      .getByRole('link', { name: 'View tests' })
      .click();
    await expect(patient.getByRole('heading', { level: 1, name: LAB })).toBeVisible();
    const labPath = new URL(patient.url()).pathname;

    await patient.getByRole('link', { name: 'Sign in to send a request' }).click();
    await patient.getByLabel('Mobile number').fill(PATIENT_PHONE);
    await patient.getByRole('button', { name: 'Send code' }).click();
    await patient.getByLabel('Digit 1').pressSequentially(DEMO_OTP);
    await expect(patient).toHaveURL(new RegExp(`${labPath}$`));

    await patient.getByRole('checkbox', { name: new RegExp(TEST_NAME) }).check();
    await patient.getByLabel('Patient name').fill(PATIENT_NAME);
    await patient.getByRole('radio', { name: 'Collect from my home' }).check();
    await patient
      .getByLabel('Home address')
      .fill('22 Rajendra Nagar, Civil Lines, Bareilly 243001');
    await patient.getByRole('checkbox', { name: /I agree to this notice/ }).check();
    // A lab that also takes money online asks how to pay; otherwise paying at the lab is the only way.
    const payAtLab = patient.getByRole('radio', { name: 'Pay at the lab' });
    if ((await payAtLab.count()) > 0) await payAtLab.check();
    await patient.getByRole('button', { name: 'Send request' }).click();

    await expect(patient).toHaveURL(/\/lab-bookings\/[a-f0-9]{24}$/);
    bookingPath = new URL(patient.url()).pathname;
    const shown = patient.getByText(/Show this code at the lab:/);
    await expect(shown).toBeVisible();
    code = (await shown.innerText()).split(':').pop()!.trim();
    expect(code).not.toBe('');
    await expect(patient.getByText('You pay at the lab. Nothing is charged online.')).toBeVisible();
    await expect(patient.getByText('Waiting for the lab', { exact: true }).first()).toBeVisible();
    await expect(patient.getByRole('button', { name: 'Download report' })).toHaveCount(0);
  });

  const owner = await signInToConsole(browser, OWNER);

  await test.step('the lab accepts the request and gives it to the collector', async () => {
    await owner.goto('/lab/bookings');
    const asked = bookingRow(owner, code);
    await expect(asked).toContainText(PATIENT_NAME);
    await asked.getByRole('button', { name: 'Accept', exact: true }).click();
    // Accepted requests leave the "New requests" tab.
    await expect(bookingRow(owner, code)).toHaveCount(0);

    await owner.goto('/lab/collection');
    const pickup = bookingRow(owner, code);
    await pickup.getByLabel('Collector', { exact: true }).selectOption({ label: COLLECTOR.name });
    await expect(pickup.getByRole('status')).toHaveText('Updated.');
  });

  await test.step('the collector marks the sample collected', async () => {
    const collector = await signInToConsole(browser, COLLECTOR);
    await collector.goto('/lab/collection');
    await bookingRow(collector, code)
      .getByRole('button', { name: 'Sample collected', exact: true })
      .click();
    await expect(bookingRow(collector, code)).toHaveCount(0);
    await collector.context().close();
  });

  await test.step('the staff upload the report', async () => {
    const reporter = await signInToConsole(browser, REPORTER);
    await reporter.goto('/lab/reports');
    const sample = bookingRow(reporter, code);
    await expect(sample).toContainText('Sample collected');
    await sample
      .locator('input[type="file"]')
      .setInputFiles({ name: 'cbc-report.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(sample.getByRole('status')).toHaveText('Report sent to the patient.');
    await expect(sample).toContainText('Report ready');
    await reporter.context().close();
  });

  await test.step('the patient downloads the report', async () => {
    await patient.goto(bookingPath);
    const [download] = await Promise.all([
      patient.waitForEvent('download'),
      patient.getByRole('button', { name: 'Download report' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(PDF), 'the file is the one the lab uploaded').toBe(true);
  });

  await owner.context().close();
  await patientContext.close();
});
