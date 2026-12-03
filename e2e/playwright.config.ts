import { defineConfig, devices } from '@playwright/test';

// Run through `pnpm journey` (stack.mjs), which starts the demo stack and sets the URLs.
export default defineConfig({
  testDir: './tests',
  // One journey on one database: no parallel runs and no retries over half-used data.
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 180_000,
  expect: { timeout: 20_000 },
  // `out/` is ignored by git, ESLint and Prettier.
  outputDir: 'out/results',
  reporter: [['list'], ['html', { outputFolder: 'out/report', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
