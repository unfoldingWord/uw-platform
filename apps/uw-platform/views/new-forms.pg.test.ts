import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { harnessItems, pages } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import { boardWorld, type BoardWorld } from '../testing/board-world.ts';
import { person } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, postForm } from '../testing/views.ts';
import { DASHBOARD_REQUEST_TAG } from './screens/new-dashboard.tsx';

const ORIGIN = { origin: 'http://localhost' };
const AREA = '00-09';
const PROGRAM = '00000000-0000-4000-8000-000000004b01';
const seedClock: Clock = { now: () => new Date('2026-10-02T06:00:00.000Z') };

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

function form(fields: Readonly<Record<string, string>>): URLSearchParams {
  return new URLSearchParams({ requestId: crypto.randomUUID(), ...fields });
}

function optionValues(document: Document, name: string): readonly string[] {
  return [...document.querySelectorAll(`select[name="${name}"] option`)].map(
    (option) => option.getAttribute('value') ?? '',
  );
}

async function inBoard(work: (world: BoardWorld) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db: Database) => work(await boardWorld(db, seedClock)));
}

async function dashboardsListOffersANewOne(world: BoardWorld): Promise<void> {
  const listed = await getHtml(world.db, world.rowanEmail, '/measures');
  expect(listed.status).toBe(200);
  const main = documentOf(listed.text).querySelector('main');
  expect(main?.querySelector('h1')?.textContent).toBe('Dashboards');
  expect(main?.querySelector('a[href="/measures/new"]')?.textContent).toContain('New dashboard');
  const shown = await getHtml(world.db, world.rowanEmail, '/measures/new');
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const document = documentOf(shown.text);
  expect(document.querySelector('textarea[name="ask"]')).not.toBeNull();
  expect(optionValues(document, 'harnessId')).toContain(world.harnessId);
}

async function requestBecomesAnItemWithItsPage(world: BoardWorld): Promise<void> {
  const ask = 'Chapters checked by language this quarter, against plan.';
  const fields = { ask, name: 'Translation progress', context: 'page', harnessId: world.harnessId };
  const sent = await postForm(world.db, world.rowanEmail, '/measures/new', form(fields), ORIGIN);
  expect(sent.status).toBe(303);
  const items = await world.db
    .select()
    .from(harnessItems)
    .where(eq(harnessItems.title, 'Dashboard request: Translation progress'));
  expect(items).toHaveLength(1);
  const item = items[0];
  expect(sent.headers.get('location')).toBe(`/harnesses/${world.harnessId}/items/${item?.id}`);
  const [page] = await world.db
    .select()
    .from(pages)
    .where(eq(pages.id, item?.pageId ?? ''));
  expect(page?.type).toBe('knowledge');
  expect(page?.jdArea).toBe('80-89');
  expect(page?.bodyMd).toContain(ask);
  expect(page?.bodyMd).toContain('A portfolio, program or project');
  expect(page?.frontmatter).toMatchObject({ jd_category: '80', tags: [DASHBOARD_REQUEST_TAG] });
}

async function anEmptyRequestIsRefusedInPlace(world: BoardWorld): Promise<void> {
  const fields = { ask: '', name: 'Nothing', context: 'organization', harnessId: world.harnessId };
  const sent = await postForm(world.db, world.rowanEmail, '/measures/new', form(fields), ORIGIN);
  expect(sent.status).toBe(200);
  const note = documentOf(sent.text).querySelector('main [role="note"]')?.textContent ?? '';
  expect(note).toContain('Not sent: Say what the dashboard should show.');
  const items = await world.db
    .select()
    .from(harnessItems)
    .where(eq(harnessItems.title, 'Dashboard request: Nothing'));
  expect(items).toHaveLength(0);
}

async function aStrangerIsToldWhyThereIsNoForm(world: BoardWorld): Promise<void> {
  const shown = await getHtml(world.db, world.stranger.email, '/measures/new');
  expect(shown.status).toBe(200);
  const main = documentOf(shown.text).querySelector('main');
  expect(main?.querySelector('form')).toBeNull();
  expect(main?.querySelector('[role="note"]')?.textContent).toContain('no agent to send this to');
  expect(await screenProblems(shown.text)).toEqual([]);
}

async function seedProgram(db: Database): Promise<void> {
  await seedPage(db, {
    id: PROGRAM,
    type: 'program',
    status: 'active',
    jdArea: AREA,
    slug: 'gateway',
    title: 'Gateway languages',
    bodyMd: '',
  });
}

async function policyFormSavesADraftAtItsLevel(db: Database): Promise<void> {
  const editor = await person(db, 'policy-writer', 'editor', AREA);
  await seedProgram(db);
  const listed = documentOf((await getHtml(db, editor.email, '/wiki/policies')).text);
  expect(listed.querySelector('main a[href="/wiki/policies/new"]')).not.toBeNull();
  const shown = await getHtml(db, editor.email, '/wiki/policies/new');
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const document = documentOf(shown.text);
  expect(optionValues(document, 'jdArea')).toEqual([AREA]);
  expect(optionValues(document, 'appliesTo')).toEqual(['', PROGRAM]);
  const fields = {
    title: 'Review sign-off',
    jdArea: AREA,
    appliesTo: PROGRAM,
    enforcement: 'required',
    from: '2027-01-01',
    until: '',
    supersedes: '',
    bodyMd: '## Purpose\n\nTwo people sign off.',
  };
  const sent = await postForm(db, editor.email, '/wiki/policies/new', form(fields), ORIGIN);
  expect(sent.status).toBe(303);
  const [made] = await db.select().from(pages).where(eq(pages.title, 'Review sign-off'));
  expect(made?.type).toBe('policy');
  expect(made?.status).toBe('draft');
  expect(made?.frontmatter).toMatchObject({
    enforcement: 'required',
    applies_to: PROGRAM,
    effective_from: '2027-01-01',
    effective_until: null,
    supersedes: [],
  });
  expect(sent.headers.get('location')).toBe(`/pages/${made?.id}?saved=1`);
  const page = documentOf((await getHtml(db, editor.email, `/pages/${made?.id}`)).text);
  expect(page.querySelector('[data-page-facts]')?.textContent).toContain('Program');
}

async function policyDatesOutOfOrderAreRefused(db: Database): Promise<void> {
  const editor = await person(db, 'policy-dater', 'editor', AREA);
  const fields = {
    title: 'Backwards',
    jdArea: AREA,
    enforcement: 'default',
    from: '2027-02-01',
    until: '2027-01-01',
    bodyMd: 'Text.',
  };
  const sent = await postForm(db, editor.email, '/wiki/policies/new', form(fields), ORIGIN);
  expect(sent.status).toBe(200);
  const note = documentOf(sent.text).querySelector('main [role="note"]')?.textContent ?? '';
  expect(note).toContain('end after the start');
  expect(await db.select().from(pages).where(eq(pages.title, 'Backwards'))).toHaveLength(0);
}

async function aViewerCannotWriteAPolicy(db: Database): Promise<void> {
  const viewer = await person(db, 'policy-reader', 'viewer', AREA);
  const shown = await getHtml(db, viewer.email, '/wiki/policies/new');
  expect(shown.status).toBe(200);
  const main = documentOf(shown.text).querySelector('main');
  expect(main?.querySelector('form')).toBeNull();
  expect(main?.querySelector('[role="note"]')?.textContent).toContain('Only an editor');
  const sent = await postForm(
    db,
    viewer.email,
    '/wiki/policies/new',
    form({ title: 'Sneaky', jdArea: AREA, enforcement: 'default', from: '2027-01-01' }),
    ORIGIN,
  );
  expect(documentOf(sent.text).querySelector('main [role="note"]')?.textContent).toContain(
    'Only an editor',
  );
  expect(await db.select().from(pages).where(eq(pages.title, 'Sneaky'))).toHaveLength(0);
}

describe.skipIf(!testServer)('New Dashboard: a request handed to the agents of a workflow', () => {
  it('is offered from the Dashboards list and names the workflows the person sees', () =>
    inBoard(dashboardsListOffersANewOne));
  it('files the request as a page and enqueues it as an item', () =>
    inBoard(requestBecomesAnItemWithItsPage));
  it('refuses an empty request in place and enqueues nothing', () =>
    inBoard(anEmptyRequestIsRefusedInPlace));
  it('tells a person with no workflow why there is no form', () =>
    inBoard(aStrangerIsToldWhyThereIsNoForm));
});

describe.skipIf(!testServer)('New Policy: a person writes a draft policy', () => {
  it('saves a draft whose level follows what it applies to', () =>
    withAppDatabase(policyFormSavesADraftAtItsLevel));
  it('refuses dates out of order in place', () => withAppDatabase(policyDatesOutOfOrderAreRefused));
  it('shows a viewer why there is no form and saves nothing they post', () =>
    withAppDatabase(aViewerCannotWriteAPolicy));
});
