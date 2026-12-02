import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { principalSchema, type ItemState, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { harnessItems, harnessRuns } from '@uw/db/schema';
import {
  revokeSeededGrant,
  seedGrant,
  seedLapsedDelegations,
  rewriteItem,
  seedEventRows,
  seedOpenItems,
  seedPerson,
} from '@uw/db/test-seed';
import { VIEW_LIMIT } from '@uw/harness';
import { clock, instant, parkAtShip, people } from '../github/testing/ship-rig.ts';
import { accepted, callerOf } from '../testing/commands.ts';
import { kernelOn, personOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { flowPath, gatePath, itemPath } from './parts/paths.ts';

const HOUR = 3_600_000;
const ROWAN = 'rowan.test@unfoldingword.org';
const KIM = 'person6@unfoldingword.org';
const VIEWER = {
  id: '00000000-0000-4000-8000-000000007301',
  email: 'home-viewer@unfoldingword.org',
};

type Home = { readonly item: ItemState; readonly rowan: Principal };

function earlier(hours: number): Date {
  return new Date(instant.getTime() - hours * HOUR);
}

async function lapsedDelegation(db: Database, home: Home): Promise<void> {
  const kernel = kernelOn(db, { now: () => earlier(3) });
  accepted(
    await kernel.delegations.grant(callerOf(home.rowan), {
      maxTier: null,
      harnessId: home.item.harnessId,
      persona: 'agent:scout',
      capability: 'build',
      expiresAt: earlier(1),
      supersedes: null,
    }),
  );
}

async function failedRun(db: Database, home: Home): Promise<void> {
  await db.insert(harnessRuns).values({
    id: '00000000-0000-4000-8000-000000007310',
    harnessId: home.item.harnessId,
    itemId: home.item.itemId,
    persona: `agent:${home.rowan.personId ?? ''}/laptop`,
    delegationId: null,
    runShape: 'external-run',
    engine: 'external',
    model: 'claude-sonnet-5',
    costBasis: 'subscription',
    traceId: '00000000-0000-4000-8000-000000007311',
    outcome: 'failed',
    failure: 'retries_exhausted',
    startedAt: earlier(2),
    endedAt: earlier(1.5),
  });
}

async function manyFailedRuns(db: Database, home: Home): Promise<void> {
  const runs = Array.from({ length: 50 }, (_, n) => {
    const tail = (0x7400 + n).toString(16).padStart(12, '0');
    return {
      id: `00000000-0000-4000-8000-${tail}`,
      harnessId: home.item.harnessId,
      itemId: home.item.itemId,
      persona: `agent:${home.rowan.personId ?? ''}/laptop`,
      runShape: 'external-run',
      engine: 'external',
      model: 'claude-sonnet-5',
      costBasis: 'subscription',
      traceId: '00000000-0000-4000-8000-000000007311',
      outcome: 'failed',
      failure: 'retries_exhausted',
      startedAt: earlier(2),
      endedAt: earlier(1.5),
    };
  });
  await db.insert(harnessRuns).values(runs);
}

async function seeded(db: Database): Promise<Home> {
  const { rowan } = await people(db);
  const item = await parkAtShip(db, kernelOn(db, clock), rowan);
  const home = { item, rowan };
  await lapsedDelegation(db, home);
  await failedRun(db, home);
  return home;
}

type HandOff = { readonly why: string; readonly rounds: number | null };

async function handedOffToRowan(
  db: Database,
  handOff: HandOff = { why: 'review_rounds_exhausted', rounds: 3 },
): Promise<ItemState> {
  const { rowan } = await people(db);
  const item = await parkAtShip(db, kernelOn(db, clock), rowan);
  const personId = rowan.personId ?? '';
  await rewriteItem(db, item.itemId, { claimedBy: `human:${personId}`, claimantKind: 'person' });
  await seedEventRows(db, [
    {
      id: '00000000-0000-4000-8000-000000007320',
      harnessId: item.harnessId,
      itemId: item.itemId,
      name: 'handed_to_person',
      actor: 'agent:system',
      evidence: { personId, ...handOff },
      traceId: '00000000-0000-4000-8000-000000007321',
      at: earlier(1),
    },
  ]);
  return item;
}

function homeOf(db: Database, email: string, headers: Readonly<Record<string, string>> = {}) {
  return getHtml(db, email, '/', headers, clock);
}

function linksOf(html: string): readonly [string | null, string][] {
  const { document } = new JSDOM(html).window;
  return [...document.querySelectorAll('main ul[aria-label="Waiting on you"] li a')].map((link) => [
    link.getAttribute('href'),
    link.textContent ?? '',
  ]);
}

async function handOffShows(db: Database): Promise<void> {
  const item = await handedOffToRowan(db);
  const rowan = linksOf((await homeOf(db, ROWAN)).text);
  expect(rowan).toContainEqual([
    itemPath(item.harnessId, item.itemId),
    'Show the board was handed to you after three review rounds',
  ]);
  const kim = linksOf((await homeOf(db, KIM)).text);
  expect(kim.map(([, text]) => text).filter((text) => text.includes('handed to you'))).toEqual([]);
}

async function unreadableShows(db: Database): Promise<void> {
  const item = await handedOffToRowan(db, { why: 'review_unreadable', rounds: null });
  expect(linksOf((await homeOf(db, ROWAN)).text)).toContainEqual([
    itemPath(item.harnessId, item.itemId),
    'Show the board was handed to you because its review could not be read',
  ]);
}

async function listsInOrder(db: Database): Promise<void> {
  const { item } = await seeded(db);
  const page = await homeOf(db, ROWAN);
  expect(page.status).toBe(200);
  expect(linksOf(page.text)).toEqual([
    [gatePath(item.harnessId, item.itemId), 'Decide Show the board at Merge'],
    [
      flowPath(item.harnessId),
      'Your delegation to agent:scout on software lapsed 2026-10-02 08:00 UTC',
    ],
    [itemPath(item.harnessId, item.itemId), 'A run failed on Show the board: Retries exhausted'],
  ]);
}

async function countIsRows(db: Database): Promise<void> {
  await seeded(db);
  const page = await homeOf(db, ROWAN);
  const { document } = new JSDOM(page.text).window;
  expect(document.querySelector('main h1')?.textContent).toBe('Hello, Rowan');
  expect(document.querySelector('main h1 + p')?.textContent).toBe('3 things are waiting on you');
  expect(linksOf(page.text)).toHaveLength(3);
}

async function cappedSaysAtLeast(db: Database): Promise<void> {
  const home = await seeded(db);
  await manyFailedRuns(db, home);
  const page = await homeOf(db, ROWAN);
  const { document } = new JSDOM(page.text).window;
  expect(document.querySelector('main h1 + p')?.textContent).toBe(
    'At least 52 things are waiting on you',
  );
  expect(document.querySelector('main [role="note"]')?.textContent).toBe(
    'At least 50 runs failed on your items in the last 7 days. The newest 50 are listed.',
  );
  expect(document.querySelector('main dl dt + dd')?.textContent).toBe('At least 52');
  expect(linksOf(page.text)).toHaveLength(52);
}

async function notesOf(db: Database): Promise<readonly (string | null)[]> {
  const { document } = new JSDOM((await homeOf(db, ROWAN)).text).window;
  return [document.querySelector('main h1 + p')?.textContent ?? null].concat(
    [...document.querySelectorAll('main [role="note"]')].map((note) => note.textContent),
  );
}

async function parkedAndLapsedCaps(db: Database): Promise<void> {
  const home = await seeded(db);
  const { harnessId } = home.item;
  const parked = { harnessId, stageKey: 'build', count: VIEW_LIMIT, priority: -1 };
  await seedOpenItems(db, { ...parked, gateStatus: 'parked' });
  expect(await notesOf(db)).toEqual([
    'At least 3 things are waiting on you',
    'A harness has at least 5,000 parked items. Gates are read from the 5,000 with the highest priority on each harness.',
  ]);
  await seedLapsedDelegations(db, {
    personId: home.rowan.personId ?? '',
    harnessId,
    persona: 'agent:builder',
    count: VIEW_LIMIT,
    lapsedAt: earlier(2),
  });
  expect((await notesOf(db)).slice(1)).toEqual([
    'A harness has at least 5,000 parked items. Gates are read from the 5,000 with the highest priority on each harness.',
    'At least 5,000 of your delegations lapsed in the last 7 days. The latest 5,000 are read.',
  ]);
}

async function seedViewer(db: Database): Promise<void> {
  await seedPerson(db, VIEWER);
  await seedGrant(db, {
    id: '00000000-0000-4000-8000-000000007302',
    personId: VIEWER.id,
    role: 'viewer',
    scopeKind: 'jd_area',
    scopeArea: '80-89',
    grantedAt: earlier(48),
    expiresAt: null,
  });
}

async function emptyHome(db: Database): Promise<void> {
  await seeded(db);
  await seedViewer(db);
  const page = await homeOf(db, VIEWER.email);
  expect(page.status).toBe(200);
  expect(linksOf(page.text)).toEqual([]);
  const { document } = new JSDOM(page.text).window;
  expect(document.querySelector('main [role="note"]')).toBeNull();
  expect(document.querySelector('main')?.textContent).toContain(
    'Nothing is waiting on you right now.',
  );
}

async function pushControl(db: Database): Promise<void> {
  await seeded(db);
  await seedViewer(db);
  const { document } = new JSDOM((await homeOf(db, VIEWER.email)).text).window;
  const control = document.querySelector('main [data-push]');
  const button = control?.querySelector('button[data-push-toggle]');
  expect(button?.textContent?.trim()).toBe('Turn on notifications on this device');
  expect(button?.getAttribute('class')).not.toContain('human');
  expect(control?.querySelector('[data-push-outcome][role="status"]')).not.toBeNull();
}

async function highItemHidden(db: Database): Promise<void> {
  const { item } = await seeded(db);
  const gate = gatePath(item.harnessId, item.itemId);
  expect(linksOf((await homeOf(db, KIM)).text).map(([href]) => href)).toEqual([gate]);
  await db
    .update(harnessItems)
    .set({ riskTier: 'high', riskDomains: ['acl'] })
    .where(eq(harnessItems.id, item.itemId));
  expect(linksOf((await homeOf(db, KIM)).text)).toEqual([]);
  expect(linksOf((await homeOf(db, ROWAN)).text).map(([href]) => href)).toContain(gate);
}

async function fragmentOnly(db: Database): Promise<void> {
  const { item } = await seeded(db);
  const page = await homeOf(db, ROWAN, { 'x-uw-fragment': 'main' });
  expect(page.status).toBe(200);
  expect(page.headers.get('cache-control')).toBe('no-store');
  expect(page.headers.get('vary')).toBe('x-uw-fragment');
  expect(page.text).not.toMatch(/<html|<main|<nav|<!DOCTYPE/i);
  const marker = `<div data-live="" data-live-harness="${item.harnessId}" data-live-screen="home" data-cursor="`;
  expect(page.text.startsWith(marker)).toBe(true);
  expect(page.text.slice(marker.length)).toMatch(/^[1-9]\d*" data-refresh-every="60000"><\/div>/);
  expect(page.text).toContain('data-refresh-every="60000"');
  expect(page.text).toContain('Decide Show the board at Merge');
}

async function noProblems(db: Database): Promise<void> {
  await seeded(db);
  const page = await homeOf(db, ROWAN);
  expect(await screenProblems(page.text)).toEqual([]);
  await seedViewer(db);
  expect(await screenProblems((await homeOf(db, VIEWER.email)).text)).toEqual([]);
}

const KIM_ADMIN_GRANT = '00000000-0000-4000-8000-000000020600';

async function kimLosesAdmin(db: Database): Promise<void> {
  const { item } = await seeded(db);
  const kim = await personOn(db, '00000000-0000-4000-8000-000000000106', KIM, instant);
  const kernel = kernelOn(db, clock);
  const delegation = accepted(
    await kernel.delegations.grant(callerOf(kim), {
      maxTier: null,
      harnessId: item.harnessId,
      persona: 'agent:scout',
      capability: 'build',
      expiresAt: null,
      supersedes: null,
    }),
  );
  await revokeSeededGrant(db, KIM_ADMIN_GRANT, instant);
  const scout = principalSchema.parse({
    identity: 'agent:scout',
    kind: 'agent',
    personId: kim.personId,
    email: null,
    grants: [],
    interactive: false,
  });
  await kernel.delegations.beat(callerOf(scout), { delegationId: delegation.id });
  expect(linksOf((await homeOf(db, ROWAN)).text)).toContainEqual([
    flowPath(item.harnessId),
    'A delegation to agent:scout on software lapsed 2026-10-02 09:00 UTC because its person no longer holds admin',
  ]);
}

async function lookOfHome(db: Database): Promise<void> {
  await seeded(db);
  const { document } = new JSDOM((await homeOf(db, ROWAN)).text).window;
  expect(document.querySelector('main h1')?.textContent).toBe('Hello, Rowan');
  const card = document.querySelector('main section[aria-labelledby="harnesses-heading"] li');
  expect(card?.querySelectorAll('ol[aria-label="Items by stage"] li').length).toBe(8);
  expect(card?.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toMatch(
    /^Runs per day on /,
  );
  expect(card?.textContent).toMatch(/\d+ items/);
  expect(document.querySelector('main section[data-push]')).not.toBeNull();
}

describe.skipIf(!testServer)('Home', () => {
  it('UI-9 Home greets the person, lists what waits on them, and shows a card per harness with its stages and 30 days of runs', () =>
    withAppDatabase(lookOfHome));
  it('WB-9 Home lists the gates the person can decide, then lapsed delegations, then failed runs, each deep-linked', () =>
    withAppDatabase(listsInOrder));
  it('WB-9 the count Home shows is the number of rows it lists', () =>
    withAppDatabase(countIsRows));
  it('WB-9 Home says at least when the failed runs it lists stop at 50', () =>
    withAppDatabase(cappedSaysAtLeast));
  it('Home says at least when the parked items or lapsed delegations it reads stop at 5,000', () =>
    withAppDatabase(parkedAndLapsedCaps));
  it('WB-9 an empty Home says nothing is waiting', () => withAppDatabase(emptyHome));
  it('WB-9 a high item the person lacks the domain grant for is not on Home', () =>
    withAppDatabase(highItemHidden));
  it('NT-4 Home shows another admin a delegation that lapsed because its person lost admin', () =>
    withAppDatabase(kimLosesAdmin));
  it('the main fragment answers only the main content with no shell', () =>
    withAppDatabase(fragmentOnly));
  it('Home renders with no screen problems', () => withAppDatabase(noProblems));
  it('Home lists an item handed to the person after three review rounds, for that person only', () =>
    withAppDatabase(handOffShows));
  it('Home says an item was handed to the person because its review could not be read', () =>
    withAppDatabase(unreadableShows));
  it('Home offers a control to turn notifications on for this device', () =>
    withAppDatabase(pushControl));
});
