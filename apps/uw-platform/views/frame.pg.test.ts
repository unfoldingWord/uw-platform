import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { clock, parkAtShip, people } from '../github/testing/ship-rig.ts';
import { callerOf } from '../testing/commands.ts';
import { kernelOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, getHtmlWithEnv } from '../testing/views.ts';
import { agentQueuesPath, queuePath, gatesPath, healthPath, homePath } from './parts/paths.ts';

const ROWAN = 'rowan.test@unfoldingword.org';

function documentOf(html: string): Document {
  return new JSDOM(html).window.document;
}

function desktopNav(document: Document): Element {
  const nav = document.querySelector('aside nav[aria-label="Main"]');
  if (nav === null) throw new Error('no desktop navigation');
  return nav;
}

async function parked(db: Database) {
  const { rowan } = await people(db);
  const kernel = kernelOn(db, clock);
  const item = await parkAtShip(db, kernel, rowan);
  await kernel.stages.setTitle(callerOf(rowan), { harnessId: item.harnessId, title: 'Software' });
  return item;
}

async function sidebarReadsTheFrame(db: Database): Promise<void> {
  const item = await parked(db);
  const document = documentOf((await getHtml(db, ROWAN, '/', {}, clock)).text);
  const nav = desktopNav(document);
  const today = nav.querySelector(`a[href="${homePath()}"]`);
  expect(today?.textContent).toContain('Today');
  expect(today?.querySelector('[aria-label$="waiting on you"]')?.textContent).toBe('1');
  expect(nav.querySelector(`a[href="${agentQueuesPath()}"]`)?.textContent).toContain(
    'Agent Queues',
  );
  const workflow = nav.querySelector(`a[href="${queuePath(item.harnessId)}"]`);
  expect(workflow?.textContent).toContain('Software');
  expect(workflow?.textContent).toContain('1');
  expect(nav.querySelector(`a[href="${healthPath()}"]`)?.textContent).toContain('Health');
  expect(nav.querySelector(`a[href="${gatesPath()}"]`)).toBeNull();
  brandAndPerson(document);
}

function brandAndPerson(document: Document): void {
  const side = document.querySelector('aside');
  expect(side?.querySelector('img')?.getAttribute('alt')).toBe('unfoldingWord');
  expect(side?.textContent).toContain('Platform');
  expect(side?.textContent).toContain('Rowan Test');
}

async function areasInPrototypeOrder(db: Database): Promise<void> {
  await parked(db);
  const nav = desktopNav(documentOf((await getHtml(db, ROWAN, '/', {}, clock)).text));
  const headings = [...nav.querySelectorAll('[data-area]')].map((element) =>
    element.getAttribute('data-area'),
  );
  expect(headings).toEqual(['00-09', '10-19', '30-39', '40-49', '90-99']);
}

async function unbuiltLeaveForMore(db: Database): Promise<void> {
  await parked(db);
  const document = documentOf((await getHtml(db, ROWAN, '/', {}, clock)).text);
  const nav = desktopNav(document);
  const more = nav.querySelector('[data-more]');
  expect(more?.querySelector('summary')?.textContent).toContain('More');
  for (const label of ['Ledger', 'Modules', 'Grants', 'Engagements', 'Development']) {
    const row = [...nav.querySelectorAll('[aria-disabled="true"]')].find((element) =>
      element.textContent?.includes(label),
    );
    expect(row?.closest('[data-more]'), label).not.toBeNull();
    expect(row?.getAttribute('class'), label).toContain('text-side-text-3');
    expect(row?.textContent, label).not.toMatch(/Coming Soon|Future/);
    expect(row?.closest('a'), label).toBeNull();
  }
  expect(document.querySelector('header [aria-disabled="true"]')).toBeNull();
  expect(document.querySelector('header form[role="search"]')?.getAttribute('action')).toBe(
    '/search',
  );
  expect(nav.querySelector('[data-area="20-29"]')).toBeNull();
  expect(nav.querySelector('[data-area="30-39"]')?.textContent).toContain('Infrastructure');
}

async function meetingsIsBuilt(db: Database): Promise<void> {
  await parked(db);
  const nav = desktopNav(documentOf((await getHtml(db, ROWAN, '/', {}, clock)).text));
  const link = [...nav.querySelectorAll('a')].find((anchor) =>
    anchor.textContent?.includes('Meetings'),
  );
  expect(link?.getAttribute('href')).toBe('/meetings');
  expect(link?.closest('[data-more]')).toBeNull();
}

async function statusBarSays(db: Database): Promise<void> {
  await parked(db);
  const env = { COMMIT_SHA: 'bf10f9f9999999999999999999999999999999999', ENVIRONMENT: 'staging' };
  const html = await getHtmlWithEnv(db, ROWAN, '/', env, clock);
  const status = documentOf(html.text).querySelector('footer[aria-label="Status"]');
  const text = status?.textContent ?? '';
  expect(text).toContain('Loaded');
  expect(text).toContain('1 gate open');
  expect(text).toContain('0 agents');
  expect(text).toContain('queue off');
  expect(text).toContain('bf10f9f');
  expect(text).not.toContain('bf10f9f9');
  expect(text).toContain('staging');
  expect(text).toMatch(/db (?:\d+ ms|not measured)/);
}

async function phoneHeader(db: Database): Promise<void> {
  await parked(db);
  const document = documentOf((await getHtml(db, ROWAN, '/', {}, clock)).text);
  const phone = document.querySelector('section[aria-label="Menu"]');
  expect(phone?.querySelector('img')?.getAttribute('alt')).toBe('unfoldingWord');
  expect(phone?.textContent).toContain('Today');
  expect(phone?.querySelector('[aria-label$="waiting on you"]')?.textContent).toBe('1');
}

async function noProblems(db: Database): Promise<void> {
  await parked(db);
  expect(await screenProblems((await getHtml(db, ROWAN, '/', {}, clock)).text)).toEqual([]);
}

describe.skipIf(!testServer)('UI-5 the frame', () => {
  it('UI-5 the sidebar carries the logo, Today with its count, each workflow under Agent Queues, Health and the person', () =>
    withAppDatabase(sidebarReadsTheFrame));
  it('UI-5 the sidebar groups the platform by area in the prototype order, leaving out groups with nothing built', () =>
    withAppDatabase(areasInPrototypeOrder));
  it('ADR 0029 every unbuilt module leaves its group for More, carries no pill and opens nothing, an all-unbuilt group is gone, and search is built', () =>
    withAppDatabase(unbuiltLeaveForMore));
  it('#254 Meetings is built: the sidebar links it under unfoldingWord Home, not under More', () =>
    withAppDatabase(meetingsIsBuilt));
  it('UI-5 the status bar says what loaded, what is open, what is on, the commit and where', () =>
    withAppDatabase(statusBarSays));
  it('UI-5 on a phone a header shows the mark, the page and the count waiting', () =>
    withAppDatabase(phoneHeader));
  it('UI-5 the framed page passes the screen checks in both themes', () =>
    withAppDatabase(noProblems));
});
