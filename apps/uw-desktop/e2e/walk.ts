import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  browsePage,
  createPage,
  filePath,
  seedOf,
  serverPage,
  serverReplicas,
  updateBefore,
  type Before,
  type Seed,
} from './platform.ts';
import { between, clickWhenShown, fill, go, heading, shownText, statusLine } from './screens.ts';
import { until } from './stack.ts';
import type { Driver } from './webdriver.ts';

export type Pages = { readonly read: Seed; readonly file: Seed; readonly clash: Seed };

export type Walk = {
  readonly driver: Driver;
  readonly folder: string;
  readonly stop: () => Promise<void>;
  readonly restart: (before: readonly Before[]) => Promise<void>;
};

const FOLDER_FIELD = 'input[name="path"][required]';

const log = (step: string): void => console.log(`e2e: ${step}`);

export async function seedPages(): Promise<Pages> {
  const pages = {
    read: seedOf('field-notes', 'Field notes'),
    file: seedOf('shared-plan', 'Shared plan'),
    clash: seedOf('trip-report', 'Trip report'),
  };
  await createPage(pages.read, 'Alpha line.\n\nBeta line.');
  await createPage(pages.file, 'Line one.\n\nLine two.');
  await createPage(pages.clash, 'First line.\n\nSecond line.');
  await browsePage(pages.read);
  return pages;
}

async function firstSync(walk: Walk): Promise<void> {
  const driver = walk.driver;
  await until(
    async () => ((await statusLine(driver)).startsWith('Up to date') ? true : null),
    'sync',
  );
  const rows = await serverReplicas();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.platform, 'desktop');
  assert.match(rows[0]?.label ?? '', /^Desktop on \S/);
  log(`first sync as ${rows[0]?.label ?? ''}`);
}

async function chooseFolder(walk: Walk, pages: Pages): Promise<void> {
  const driver = walk.driver;
  await go(driver, '/desktop/settings');
  await driver.type(FOLDER_FIELD, walk.folder);
  await driver.click(`form:has(${FOLDER_FIELD}) button[type="submit"]`);
  const file = filePath(walk.folder, pages.file);
  await until(async () => (existsSync(file) ? true : null), `the file ${file}`);
  log('the markdown folder holds the pages');
}

async function readPage(walk: Walk, pages: Pages): Promise<void> {
  const driver = walk.driver;
  await shownText(driver, '/wiki', (text) => text.includes(pages.read.title));
  const text = await shownText(driver, `/pages/${pages.read.id}`, (seen) =>
    seen.includes('Beta line.'),
  );
  assert.equal(await heading(driver), pages.read.title);
  assert.ok(text.includes('Alpha line.'));
  log('read a page');
}

async function editInApp(driver: Driver, page: Seed, bodyMd: string): Promise<void> {
  await go(driver, `/pages/${page.id}/edit`);
  await fill(driver, 'form[data-offline-command="update_page"] textarea[name="bodyMd"]', bodyMd);
  await driver.click('form[data-offline-command="update_page"] button[type="submit"]');
  await until(
    async () =>
      (await driver.run<string>('return location.pathname;')) === `/pages/${page.id}` ? true : null,
    'the saved page',
  );
}

function editFile(walk: Walk, page: Seed): void {
  const file = filePath(walk.folder, page);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes('Line two.'));
  writeFileSync(file, text.replace('Line two.', 'Line two, changed in the folder.'));
}

async function offlineEdits(walk: Walk, pages: Pages): Promise<void> {
  const driver = walk.driver;
  await walk.stop();
  log('server stopped');
  await editInApp(driver, pages.read, 'Alpha line.\n\nBeta line.\n\nGamma line written offline.');
  await editInApp(driver, pages.clash, 'First line.\n\nSecond line, changed offline.');
  editFile(walk, pages.file);
  const titles = [pages.read, pages.file, pages.clash].map((page) => `Edit to ${page.title}`);
  await shownText(driver, '/offline/reconnect', (text) => {
    const waiting = between(text, 'Waiting to send', 'Sent recently');
    return titles.every((title) => waiting.includes(title));
  });
  assert.match(await statusLine(driver), /^Offline/);
  log('edited offline in the app and in the folder');
}

async function reconnect(walk: Walk, pages: Pages): Promise<void> {
  await walk.restart([updateBefore(pages.clash, 1, 'First line, changed online.\n\nSecond line.')]);
  log('server restarted, and someone else changed a page first');
  await clickWhenShown(walk.driver, '[data-desktop-action="sync"]', 'the Sync now button');
  const read = await until(async () => {
    const page = await serverPage(pages.read);
    return page.version === 2 ? page : null;
  }, 'the edit made in the app');
  const file = await until(async () => {
    const page = await serverPage(pages.file);
    return page.version === 2 ? page : null;
  }, 'the edit made in the folder');
  assert.ok(read.bodyMd.includes('Gamma line written offline.'));
  assert.ok(file.bodyMd.includes('Line two, changed in the folder.'));
  log('both edits saved');
}

async function conflictHeld(walk: Walk, pages: Pages): Promise<void> {
  const clash = await serverPage(pages.clash);
  assert.equal(clash.bodyMd, 'First line, changed online.\n\nSecond line.');
  const text = await shownText(walk.driver, '/offline/reconnect', (seen) =>
    between(seen, 'Waiting on you', 'Waiting to send').includes(`Edit to ${pages.clash.title}`),
  );
  assert.ok(between(text, 'Waiting on you', 'Waiting to send').includes('Conflict'));
  const file = filePath(walk.folder, pages.file);
  await until(
    async () => (readFileSync(file, 'utf8').includes('uw_version: 2') ? true : null),
    'the folder file to show the saved version',
  );
  log('the conflict is held in the reconnect review');
}

export async function walkDesktop(walk: Walk, pages: Pages): Promise<void> {
  await firstSync(walk);
  await chooseFolder(walk, pages);
  await readPage(walk, pages);
  await offlineEdits(walk, pages);
  await reconnect(walk, pages);
  await conflictHeld(walk, pages);
}
