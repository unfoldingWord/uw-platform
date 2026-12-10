import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { domId } from '@uw/ui/components/text.ts';
import { JSDOM } from 'jsdom';
import { filePath, type Seed } from './platform.ts';
import { mainText, statusLine, within } from './screens.ts';
import { ORIGIN, until } from './stack.ts';
import { on, oneWindow, pathOf, untilShown, type Surfaces } from './surfaces.ts';
import type { Driver } from './webdriver.ts';

export type Leg = {
  readonly driver: Driver;
  readonly surfaces: Surfaces;
  readonly folder: string;
};

const HEADINGS = 'aside[data-side] nav p[data-area]';
const ACCOUNT = 'button[popovertarget]';
const LOG_OUT = 'a[href="/cdn-cgi/access/logout"]';
const RATE_LIMIT_MS = 10_000;
const COPY_WIKI = 'The pages held on this device, by area.';
const RETURN_MS = 35_000;

function submitOf(command: string, scope: string): string {
  return `form#${domId('form', command, scope)} button[type="submit"]`;
}

const log = (step: string): void => console.log(`e2e: ${step}`);

async function serverHeadings(): Promise<readonly string[]> {
  const html = await (await fetch(`${ORIGIN}/`)).text();
  const nodes = new JSDOM(html).window.document.querySelectorAll(HEADINGS);
  return [...nodes].map((node) => node.textContent.trim());
}

function liveHeadings(driver: Driver): Promise<readonly string[]> {
  return driver.run<string[]>(
    'return [...document.querySelectorAll(arguments[0])].map((node) => node.textContent.trim());',
    HEADINGS,
  );
}

export async function visit(driver: Driver, path: string): Promise<void> {
  await driver.run('location.assign(arguments[0]);', path);
}

function livePath(driver: Driver): Promise<string> {
  return driver.run<string>('return location.pathname;');
}

async function untilLivePage(driver: Driver, path: string, what: string): Promise<void> {
  await until(async () => {
    const at = await driver.run<string>(
      "return document.readyState === 'complete' ? location.origin + location.pathname : '';",
    );
    return at === `${ORIGIN}${path}` ? true : null;
  }, what);
}

export async function liveToday(leg: Leg): Promise<void> {
  await untilShown(leg.driver, leg.surfaces, 'live', 'the live platform at launch');
  await untilLivePage(leg.driver, '/', 'the live Today page');
  const seen = await liveHeadings(leg.driver);
  assert.ok(seen.length > 0, 'the live page shows sidebar headings');
  assert.deepEqual(seen, await serverHeadings());
  log(`live Today shows the server's ${String(seen.length)} sidebar headings`);
}

async function untilMain(driver: Driver, wanted: (text: string) => boolean, what: string) {
  await until(async () => (wanted(await mainText(driver)) ? true : null), what);
}

async function localAt(leg: Leg, path: string, what: string): Promise<void> {
  await untilShown(leg.driver, leg.surfaces, 'local', what);
  await until(async () => ((await pathOf(leg.driver)) === path ? true : null), what);
}

export async function openSettings(leg: Leg): Promise<void> {
  await on(leg.driver, leg.surfaces, 'live');
  await visit(leg.driver, '/desktop/settings');
  await localAt(leg, '/desktop/settings', 'Settings, opened from the live page');
  log('Settings opened from the live page');
}

export async function backToLive(leg: Leg): Promise<void> {
  await on(leg.driver, leg.surfaces, 'local');
  await leg.driver.click(submitOf('back', 'desktop-settings'));
  await untilShown(leg.driver, leg.surfaces, 'live', 'the live page after Back');
  log('Back shows the live page again');
}

async function freshProbe(leg: Leg): Promise<number> {
  await on(leg.driver, leg.surfaces, 'local');
  await leg.driver.run("dispatchEvent(new Event('online'));");
  const asked = Date.now();
  await wait(1000);
  return asked;
}

export async function fallBack(leg: Leg, stop: () => Promise<void>, read: Seed): Promise<void> {
  const probed = await freshProbe(leg);
  await stop();
  log('server stopped');
  await on(leg.driver, leg.surfaces, 'live');
  await leg.driver.click('aside[data-side] nav a[href="/wiki"]');
  const since = Date.now() - probed;
  assert.ok(since < RATE_LIMIT_MS, `the click came ${String(since)} ms after a probe answered up`);
  await localAt(leg, '/wiki', 'the copy of /wiki in place of the live page');
  await until(
    async () => (/^Offline/.test(await statusLine(leg.driver)) ? true : null),
    'the Offline line',
  );
  await untilMain(leg.driver, (text) => text.includes(read.title), 'the copy of the wiki');
  assert.ok(await oneWindow(leg.driver, leg.surfaces), 'the copy is in the same window');
  log('a failed live navigation shows the same path from the copy, with the Offline line');
}

async function liveShows(leg: Leg, page: Seed, text: string): Promise<void> {
  await until(async () => {
    await visit(leg.driver, `/pages/${page.id}`);
    await untilLivePage(leg.driver, `/pages/${page.id}`, `the live page ${page.title}`);
    return (await mainText(leg.driver)).includes(text) ? true : null;
  }, `the live page ${page.title} to show ${text}`);
}

export type Return = {
  readonly restart: () => Promise<void>;
  readonly landing: string;
  readonly edits: readonly (readonly [Seed, string])[];
};

export async function automaticReturn(leg: Leg, back: Return): Promise<void> {
  await on(leg.driver, leg.surfaces, 'local');
  const started = Date.now();
  await back.restart();
  const left = Math.max(0, RETURN_MS - (Date.now() - started));
  await untilShown(leg.driver, leg.surfaces, 'live', 'the return to live', left);
  log(`back on the live page ${String(Math.round((Date.now() - started) / 1000))} s after restart`);
  assert.equal(
    await livePath(leg.driver),
    back.landing,
    'the return opens the page the copy shows',
  );
  log(`the return opened ${back.landing}, the page the copy showed`);
  for (const [page, text] of back.edits) await liveShows(leg, page, text);
  log('both offline edits show on the live page');
}

export async function openReview(leg: Leg): Promise<void> {
  await on(leg.driver, leg.surfaces, 'live');
  await visit(leg.driver, '/offline/reconnect');
  await localAt(leg, '/offline/reconnect', 'Reconnect Review, opened from the live page');
}

async function logOut(driver: Driver): Promise<void> {
  await until(async () => {
    await driver.click(ACCOUNT);
    await driver.click(LOG_OUT);
    return true;
  }, 'the Log Out link in the account menu');
}

export async function signOut(leg: Leg, file: Seed, pages: readonly Seed[]): Promise<void> {
  const kept = filePath(leg.folder, file);
  await logOut(leg.driver);
  await localAt(leg, '/desktop/sign-out', 'the sign-out screen from the copy');
  await untilMain(leg.driver, (text) => text.includes('will be lost'), 'the unsent work listed');
  await leg.driver.click(submitOf('back', 'desktop-sign-out'));
  await localAt(leg, '/offline/reconnect', 'Reconnect Review again after Keep working');
  assert.ok(existsSync(kept), 'Keep working erases nothing');
  log('Log Out asks first, and Keep working goes back to Reconnect Review');
  await leg.driver.click(submitOf('back', 'desktop-back'));
  await untilShown(
    leg.driver,
    leg.surfaces,
    'live',
    'the live page after Back on Reconnect Review',
  );
  log('Back on Reconnect Review shows the live page again');
  await logOut(leg.driver);
  await localAt(leg, '/desktop/sign-out', 'the sign-out screen from the live page');
  await leg.driver.click(submitOf('sign_out', 'desktop-sign-out'));
  await untilShown(leg.driver, leg.surfaces, 'live', 'the live page after signing out');
  await until(async () => (existsSync(kept) ? null : true), 'the folder files to be erased');
  await copyErased(leg, pages);
  log('confirmed sign-out erased the copy, its waiting work and its folder');
}

async function copyErased(leg: Leg, pages: readonly Seed[]): Promise<void> {
  await on(leg.driver, leg.surfaces, 'local');
  await within(leg.driver, '/wiki');
  await untilMain(
    leg.driver,
    (text) => text.includes(COPY_WIKI) && pages.every((page) => !text.includes(page.title)),
    'the copy without any page',
  );
  await within(leg.driver, '/offline/reconnect');
  await untilMain(leg.driver, (text) => !text.includes('Edit to '), 'no waiting work in the copy');
}
