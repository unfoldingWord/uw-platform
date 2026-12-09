import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDatabase, type TestDatabase } from '../../../packages/db/test-database.ts';
import {
  DRIVER,
  application,
  buildApp,
  bundleServer,
  startDriver,
  startServer,
  stopDriver,
  stopServer,
} from './stack.ts';
import { screenDump } from './screens.ts';
import { seedPages, walkDesktop } from './walk.ts';
import { openSession, type Driver } from './webdriver.ts';

function needed(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Set ${name} to run the desktop e2e.`);
  return value;
}

function folders(scratch: string) {
  const make = (name: string) => {
    const path = join(scratch, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  return {
    folder: make('folder'),
    data: make('data'),
    config: make('config'),
    cache: make('cache'),
  };
}

async function walkWith(database: TestDatabase, scratch: string, server: string): Promise<void> {
  const dirs = folders(scratch);
  const env = { E2E_DATABASE_URL: database.connectionString };
  await startServer(server, env);
  const pages = await seedPages();
  const driverPath = await startDriver({
    XDG_DATA_HOME: dirs.data,
    XDG_CONFIG_HOME: dirs.config,
    XDG_CACHE_HOME: dirs.cache,
  });
  let driver: Driver | null = null;
  try {
    driver = await openSession(DRIVER, application);
    await walkDesktop(
      {
        driver,
        folder: dirs.folder,
        stop: () => stopServer(server),
        restart: (before) => startServer(server, { ...env, E2E_BEFORE: JSON.stringify(before) }),
      },
      pages,
    );
  } catch (error) {
    if (driver !== null) console.error(`e2e: the screen showed\n${await screenDump(driver)}`);
    throw error;
  } finally {
    await driver?.close().catch(() => undefined);
    stopDriver(driverPath);
  }
}

async function main(): Promise<void> {
  needed('DISPLAY');
  const testServer = needed('TEST_DATABASE_URL');
  buildApp();
  const scratch = mkdtempSync(join(tmpdir(), 'uw-desktop-e2e-'));
  const database = await createMigratedDatabase(testServer, {
    name: `uw_desktop_e2e_${randomBytes(6).toString('hex')}`,
  });
  const server = join(scratch, 'server.mjs');
  try {
    await bundleServer(server);
    await walkWith(database, scratch, server);
    console.log('e2e: passed');
  } finally {
    await stopServer(server);
    await database.drop();
    rmSync(scratch, { recursive: true, force: true });
  }
}

await main();
