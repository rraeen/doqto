// `pnpm journey`: builds the three apps, starts them in demo mode on a throwaway local MongoDB,
// seeds the demo account, runs the Playwright tests and stops everything again (LB-29).
//   pnpm journey                    build, then test
//   pnpm journey --skip-build       reuse the builds of the previous journey run
// First time on a machine: pnpm --filter @doqto/e2e exec playwright install chromium
//
// Nothing here uses real providers or data: the database lives in memory-server's temp folder on
// 127.0.0.1, uploads go to a temp folder, and every variable named in `.env.example` is set here so
// that a developer's `.env` cannot supply it. The API and the seed do not read `.env` at all.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const apiDir = path.join(root, 'apps/api');
const webDir = path.join(root, 'apps/web');
const consoleDir = path.join(root, 'apps/console');

// Not the dev ports, so a running `pnpm dev` is never mistaken for the test stack.
const PORTS = { api: 4100, web: 3100, console: 3110 };
const urls = {
  api: `http://localhost:${PORTS.api}`,
  web: `http://localhost:${PORTS.web}`,
  console: `http://localhost:${PORTS.console}`,
};

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const testArgs = args.filter((a) => a !== '--skip-build' && a !== '--');

const logDir = path.join(here, 'out/logs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doqto-journey-'));
// The API and the seed run here: neither `.env` nor `../../.env` exists from this folder.
const runDir = path.join(tmp, 'run/api');

/** Only what the operating system and the tools need: nothing from the caller's own settings. */
const OS_VARS =
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|LANG|LC_ALL|TZ|CI|PLAYWRIGHT_.*|MONGOMS_.*)$/i;
const osEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => OS_VARS.test(k)));

/** Every variable in `.env.example`, blank unless a value is given below. */
const blanks = Object.fromEntries(
  fs
    .readFileSync(path.join(root, '.env.example'), 'utf8')
    .split(/\r?\n/)
    .map((line) => /^\s*#?\s*([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter(Boolean)
    .map((name) => [name, '']),
);

function appEnv(mongoUri) {
  return {
    ...osEnv,
    ...blanks,
    NEXT_TELEMETRY_DISABLED: '1',
    PROVIDER_MODE: 'demo',
    LOG_LEVEL: 'warn',
    APP_VERSION: 'journey',
    APP_TIMEZONE: 'Asia/Kolkata',
    PORT: String(PORTS.api),
    API_PUBLIC_URL: urls.api,
    WEB_PUBLIC_URL: urls.web,
    CORS_ORIGINS: `${urls.web},${urls.console}`,
    TRUST_PROXY: '0',
    MONGODB_URI: mongoUri,
    MONGODB_DB_NAME: 'doqto_demo_journey',
    JWT_ACCESS_SECRET: 'journey-only-access-secret-not-a-real-one',
    JWT_ACCESS_TTL: '15m',
    REFRESH_TOKEN_TTL_DAYS: '30',
    HASH_PEPPER: 'journey-only-hash-pepper',
    THROTTLE_LIMIT: '10000',
    THROTTLE_TTL_SECONDS: '60',
    JOBS_ENABLED: 'true',
    BOOKING_FEE_PAISE: '2000',
    SIGNED_URL_TTL_SECONDS: '300',
    DEMO_STORAGE_DIR: path.join(tmp, 'storage'),
    LAB_REPORTS_ENABLED: 'true',
    LAB_ONLINE_PAYMENTS_ENABLED: 'true',
    LAB_INVOICES_ENABLED: 'true',
    PHARMACY_ENABLED: 'true',
    DEMO_ADMIN_PHONE: '',
    ADMIN_NAME: 'Doqto Admin',
    // A team super admin of its own for the admin check (AD-08): it sets up an authenticator,
    // which must not change how the demo account of the other journeys signs in.
    ADMIN_EMAIL: 'journey.admin@doqto.test',
    ADMIN_PASSWORD: 'JourneyAdmin2026',
    VAPID_SUBJECT: 'mailto:journey@doqto.test',
  };
}

function nextEnv(base, own) {
  return {
    ...base,
    NODE_ENV: 'production',
    API_PROXY_TARGET: `http://127.0.0.1:${PORTS.api}`,
    // The browser calls the app's own host, which proxies to the API, as in the hosted demo.
    NEXT_PUBLIC_API_URL: `${own}/api/v1`,
    NEXT_PUBLIC_SITE_URL: urls.web,
    NEXT_PUBLIC_CONSOLE_URL: urls.console,
    NEXT_PUBLIC_DEMO_MODE: 'true',
    NEXT_PUBLIC_API_MOCKS: 'false',
    NEXT_PUBLIC_BOOKING_API: 'true',
  };
}

const children = [];
let mongo;

function nextBin(appDir) {
  return createRequire(path.join(appDir, 'package.json')).resolve('next/dist/bin/next');
}

/** Asynchronous on purpose: mongod writes to a pipe that this process must keep reading. */
async function step(label, command, commandArgs, options) {
  console.warn(`\n=== ${label}`);
  const child = spawn(command, commandArgs, {
    stdio: 'inherit',
    detached: process.platform !== 'win32',
    ...options,
  });
  children.push(child);
  const status = await new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('exit', (code) => resolve(code ?? 1));
  });
  if (status !== 0) throw new Error(`${label} failed (exit ${status})`);
}

function start(label, commandArgs, options) {
  const log = fs.openSync(path.join(logDir, `${label}.log`), 'w');
  const child = spawn(process.execPath, commandArgs, {
    stdio: ['ignore', log, log],
    // Its own process group elsewhere than Windows, so the whole tree can be stopped.
    detached: process.platform !== 'win32',
    ...options,
  });
  children.push(child);
  return child;
}

function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

async function cleanUp() {
  children.splice(0).forEach(stop);
  await mongo?.stop().catch(() => undefined);
  mongo = undefined;
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.warn(`Could not remove ${tmp}`);
  }
}

function assertPortFree(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.destroy();
      reject(new Error(`Port ${port} is in use. Stop what is listening there and run again.`));
    });
    socket.once('error', () => resolve());
  });
}

async function waitFor(label, url, child) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const log = fs.readFileSync(path.join(logDir, `${label}.log`), 'utf8').slice(-4000);
  throw new Error(`${label} did not answer at ${url}. Last log lines:\n${log}`);
}

async function main() {
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  for (const port of Object.values(PORTS)) await assertPortFree(port);

  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  const mongoUri = mongo.getUri();
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\//.test(mongoUri)) {
    throw new Error('The throwaway database must be on 127.0.0.1');
  }
  const env = appEnv(mongoUri);
  // `test` makes the API skip every `.env` file (config.module.ts); demo mode still applies.
  const apiEnv = { ...env, NODE_ENV: 'test' };
  const webEnv = nextEnv(env, urls.web);
  // The pharmacy screens of the console use mocks unless each is pointed at the API.
  const consoleEnv = {
    ...nextEnv(env, urls.console),
    NEXT_PUBLIC_PHARMACY_ENABLED: 'true',
    NEXT_PUBLIC_PHARMACY_API: 'true',
    ...Object.fromEntries(
      [
        'ALERTS',
        'CASH',
        'CATEGORIES',
        'DELIVERY',
        'DELIVERY_FEES',
        'DISPUTES',
        'ORDERS',
        'PRODUCTS',
        'REVENUE',
        'SETTLEMENTS',
        'STOCK',
      ].map((name) => [`NEXT_PUBLIC_PHARMACY_${name}_API`, 'real']),
    ),
  };

  if (!skipBuild) {
    // A shell, because pnpm is a script on Windows.
    await step('Build shared and API', 'pnpm --filter "@doqto/api..." run build', {
      cwd: root,
      env: { ...env, NODE_ENV: 'production' },
      shell: true,
    });
    await step('Build patient web', process.execPath, [nextBin(webDir), 'build'], {
      cwd: webDir,
      env: webEnv,
    });
    await step('Build console', process.execPath, [nextBin(consoleDir), 'build'], {
      cwd: consoleDir,
      env: consoleEnv,
    });
  }

  await step(
    'Seed the demo account',
    process.execPath,
    [path.join(apiDir, 'dist/scripts/seed-demo-account.js')],
    {
      cwd: runDir,
      env: apiEnv,
    },
  );

  console.warn('\n=== Start the stack');
  const api = start('api', [path.join(apiDir, 'dist/main.js')], { cwd: runDir, env: apiEnv });
  await waitFor('api', `${urls.api}/api/v1/health`, api);
  const web = start('web', [nextBin(webDir), 'start', '-p', String(PORTS.web)], {
    cwd: webDir,
    env: webEnv,
  });
  const consoleApp = start('console', [nextBin(consoleDir), 'start', '-p', String(PORTS.console)], {
    cwd: consoleDir,
    env: consoleEnv,
  });
  await waitFor('web', `${urls.web}/labs`, web);
  await waitFor('console', `${urls.console}/login`, consoleApp);

  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  try {
    await step('Browser tests', process.execPath, [cli, 'test', ...testArgs], {
      cwd: here,
      env: {
        ...osEnv,
        JOURNEY_WEB_URL: urls.web,
        JOURNEY_CONSOLE_URL: urls.console,
        // Where the admin check puts its screenshots; blank means the system's temp folder.
        JOURNEY_SHOTS_DIR: process.env.JOURNEY_SHOTS_DIR ?? '',
      },
    });
  } catch (error) {
    console.error(`\nServer logs: ${logDir}`);
    throw error;
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void cleanUp().finally(() => process.exit(130)));
}

let exitCode = 1;
try {
  await main();
  exitCode = 0;
} catch (error) {
  console.error(error);
} finally {
  await cleanUp();
}
process.exit(exitCode);
