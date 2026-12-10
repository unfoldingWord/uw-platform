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
import {
  automaticReturn,
  backToLive,
  fallBack,
  liveToday,
  openReview,
  openSettings,
  signOut,
  type Leg,
} from './live.ts';
import { between, fill, go, heading, shownText, statusLine, within } from './screens.ts';
import { until } from './stack.ts';
import { findSurfaces, on } from './surfaces.ts';
import type { Driver } from './webdriver.ts';

export type Pages = { readonly read: Seed; readonly file: Seed; readonly clash: Seed };

export type Walk = {
  readonly driver: Driver;
  readonly folder: string;
  readonly stop: () => Promise<void>;
  readonly restart: (before: readonly Before[]) => Promise<void>;
};

const FOLDER_FIELD = 'input[name="path"][required]';
const EDIT_FORM = 'form[data-offline-command="update_page"]';
const SAVE_MS = 15_000;
const SAVE_TRIES = 3;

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
  await within(driver, '/desktop/settings');
  await driver.type(FOLDER_FIELD, walk.folder);
  await driver.click(`form:has(${FOLDER_FIELD}) button[type="submit"]`);
  const file = filePath(walk.folder, pages.file);
  await until(async () => (existsSync(file) ? true : null), `the file ${file}`);
  log('the markdown folder holds the pages');
}

async function readPage(walk: Walk, pages: Pages): Promise<void> {
  const driver = walk.driver;
  await shownText(driver, '/wiki', (text) => text.includes(pages.read.title), within);
  const text = await shownText(
    driver,
    `/pages/${pages.read.id}`,
    (seen) => seen.includes('Beta line.'),
    within,
  );
  assert.equal(await heading(driver), pages.read.title);
  assert.ok(text.includes('Alpha line.'));
  log('read a page');
}

async function saveOnce(driver: Driver, page: Seed): Promise<boolean> {
  const idle = await driver.run<boolean>(
    'const form = document.querySelector(arguments[0]); return form !== null && !form.hasAttribute("aria-busy");',
    EDIT_FORM,
  );
  if (idle) await driver.click(`${EDIT_FORM} button[type="submit"]`);
  return until(
    async () =>
      (await driver.run<string>('return location.pathname;')) === `/pages/${page.id}` ? true : null,
    'the saved page',
    SAVE_MS,
  ).catch(() => false);
}

async function editInApp(driver: Driver, page: Seed, bodyMd: string): Promise<void> {
  await go(driver, `/pages/${page.id}/edit`);
  await fill(driver, `${EDIT_FORM} textarea[name="bodyMd"]`, bodyMd);
  for (let tries = 0; tries < SAVE_TRIES; tries += 1) {
    if (await saveOnce(driver, page)) return;
    log(`the save of ${page.title} showed no outcome; trying again`);
  }
  throw new Error(`Timed out waiting for the saved page ${page.title}`);
}

function editFile(walk: Walk, page: Seed): void {
  const file = filePath(walk.folder, page);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes('Line two.'));
  writeFileSync(file, text.replace('Line two.', 'Line two, changed in the folder.'));
}

async function offlineEdits(walk: Walk, pages: Pages): Promise<void> {
  const driver = walk.driver;
  await editInApp(driver, pages.read, 'Alpha line.\n\nBeta line.\n\nGamma line written offline.');
  await editInApp(driver, pages.clash, 'First line.\n\nSecond line, changed offline.');
  editFile(walk, pages.file);
  const titles = [pages.read, pages.file, pages.clash].map((page) => `Edit to ${page.title}`);
  await shownText(driver, '/offline/reconnect', (text) => {
    const waiting = between(text, 'Waiting to send', 'Sent recently');
    return titles.every((title) => waiting.includes(title));
  });
  await until(
    async () => (/^Offline/.test(await statusLine(driver)) ? true : null),
    'the Offline line on Reconnect Review',
  );
  await shownText(driver, `/pages/${pages.read.id}`, (text) => text.includes('Gamma line'));
  log('edited offline in the app and in the folder, then moved to a page in the copy');
}

async function reconnect(leg: Leg, walk: Walk, pages: Pages): Promise<void> {
  const clash = updateBefore(pages.clash, 1, 'First line, changed online.\n\nSecond line.');
  await automaticReturn(leg, {
    restart: () => walk.restart([clash]),
    landing: `/pages/${pages.read.id}`,
    edits: [
      [pages.read, 'Gamma line written offline.'],
      [pages.file, 'Line two, changed in the folder.'],
    ],
  });
  const read = await serverPage(pages.read);
  const file = await serverPage(pages.file);
  assert.equal(read.version, 2);
  assert.equal(file.version, 2);
  log('both edits saved, without a Sync now click');
}

async function conflictHeld(leg: Leg, walk: Walk, pages: Pages): Promise<void> {
  const clash = await serverPage(pages.clash);
  assert.equal(clash.bodyMd, 'First line, changed online.\n\nSecond line.');
  await openReview(leg);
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

async function localSteps(leg: Leg, walk: Walk, pages: Pages): Promise<void> {
  await openSettings(leg);
  await readPage(walk, pages);
  await chooseFolder(walk, pages);
  await backToLive(leg);
}

export async function walkDesktop(walk: Walk, pages: Pages): Promise<void> {
  const leg = {
    driver: walk.driver,
    surfaces: await findSurfaces(walk.driver),
    folder: walk.folder,
  };
  await liveToday(leg);
  await on(walk.driver, leg.surfaces, 'local');
  await firstSync(walk);
  await localSteps(leg, walk, pages);
  await fallBack(leg, walk.stop, pages.read);
  await offlineEdits(walk, pages);
  await reconnect(leg, walk, pages);
  await conflictHeld(leg, walk, pages);
  await signOut(leg, pages.file, [pages.read, pages.file, pages.clash]);
}
