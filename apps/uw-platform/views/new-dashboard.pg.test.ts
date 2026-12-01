import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Harness } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { harnessItems, pages } from '@uw/db/schema';
import { projectSeededPersona, seedPage } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import { createPage } from '../pages/store.ts';
import { activatedHarness, boardWorld, type BoardWorld } from '../testing/board-world.ts';
import { callerOf } from '../testing/commands.ts';
import { kernelOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, postForm } from '../testing/views.ts';
import { DASHBOARD_REQUEST_TAG, requestBody } from './parts/dashboard-request.ts';
import { software } from '@uw/harness';

const ORIGIN = { origin: 'http://localhost' };
const PATH = '/measures/new';
const seedClock: Clock = { now: () => new Date('2026-10-02T06:00:00.000Z') };

type World = BoardWorld & { readonly other: string; readonly bare: string };

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

function noteOf(text: string): string {
  return documentOf(text).querySelector('main [role="note"]')?.textContent ?? '';
}

function optionValues(document: Document, name: string): readonly string[] {
  return [...document.querySelectorAll(`select[name="${name}"] option`)].map(
    (option) => option.getAttribute('value') ?? '',
  );
}

function builderFrontmatter(harnessId: string, identity: string, toolset: readonly string[]) {
  return {
    identity,
    owner: 'human:00000000-0000-4000-8000-000000000001',
    harness: harnessId,
    toolset,
    run_shape: 'workflow-run',
    engine: 'claude-messages',
    model: 'claude-sonnet-5',
    provider: 'anthropic',
    budget: { monthly_minor: 0, currency: 'USD' },
    capability: 'build',
    requires_tools: [],
    status: 'active',
  };
}

async function seedAgent(
  db: Database,
  harnessId: string,
  identity: string,
  toolset: readonly string[],
): Promise<void> {
  const id = crypto.randomUUID();
  await seedPage(db, {
    id,
    type: 'persona',
    status: 'active',
    jdArea: '80-89',
    slug: `persona-${id.slice(-8)}`,
    title: identity,
    bodyMd: `---\nname: ${identity.slice(6)}\ndescription: Builds dashboards.\n---\nBuild.`,
    frontmatter: builderFrontmatter(harnessId, identity, toolset),
  });
  await projectSeededPersona(db, id);
}

async function inWorld(work: (world: World) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db: Database) => {
    const board = await boardWorld(db, seedClock);
    const kernel = kernelOn(db, seedClock);
    const other = await activatedHarness(kernel, board.rowan, software, 'reports');
    const bare = await activatedHarness(kernel, board.rowan, software, 'no-builder');
    const tools = ['read_page', 'save_measure', 'save_dashboard'];
    await seedAgent(db, board.harnessId, 'agent:dashboards', tools);
    await seedAgent(db, other, 'agent:reports', tools);
    await seedAgent(db, bare, 'agent:readers', ['read_page', 'save_measure']);
    await work({ ...board, other, bare });
  });
}

function form(fields: Readonly<Record<string, string>>): URLSearchParams {
  return new URLSearchParams({ requestId: crypto.randomUUID(), ...fields });
}

function asked(harnessId: string, name = 'Translation progress') {
  return {
    ask: 'Chapters checked by language this quarter, against plan.',
    name,
    context: 'page',
    harnessId,
  };
}

const send = (world: World, body: URLSearchParams, email = world.rowanEmail) =>
  postForm(world.db, email, PATH, body, ORIGIN);

async function requestPages(world: World, name: string) {
  return world.db
    .select()
    .from(pages)
    .where(eq(pages.title, `Dashboard request: ${name}`));
}

async function itemsTitled(world: World, name: string) {
  return world.db
    .select()
    .from(harnessItems)
    .where(eq(harnessItems.title, `Dashboard request: ${name}`));
}

async function offersOnlyWorkflowsWithABuilder(world: World): Promise<void> {
  const listed = await getHtml(world.db, world.rowanEmail, '/measures');
  const main = documentOf(listed.text).querySelector('main');
  expect(main?.querySelector('h1')?.textContent).toBe('Dashboards');
  expect(main?.querySelector(`a[href="${PATH}"]`)?.textContent).toContain('New dashboard');
  const shown = await getHtml(world.db, world.rowanEmail, PATH);
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const document = documentOf(shown.text);
  expect(document.querySelector('textarea[name="ask"]')).not.toBeNull();
  const offered = optionValues(document, 'harnessId');
  expect(offered).toEqual(expect.arrayContaining([world.harnessId, world.other]));
  expect(offered).not.toContain(world.bare);
  const refused = await send(world, form(asked(world.bare, 'Bare')));
  expect(noteOf(refused.text)).toContain('Pick a workflow from the list.');
  expect(await requestPages(world, 'Bare')).toHaveLength(0);
}

async function aReaderOfTheQueueCannotSend(world: World): Promise<void> {
  const shown = await getHtml(world.db, world.viewer.email, PATH);
  expect(shown.status).toBe(200);
  const main = documentOf(shown.text).querySelector('main');
  expect(main?.querySelector('form')).toBeNull();
  expect(main?.querySelector('[role="note"]')?.textContent).toContain('no agent to send this to');
  expect(await screenProblems(shown.text)).toEqual([]);
  await send(world, form(asked(world.harnessId, 'Viewer')), world.viewer.email);
  expect(await requestPages(world, 'Viewer')).toHaveLength(0);
}

async function requestBecomesOneItemWithItsPage(world: World): Promise<void> {
  const body = form(asked(world.harnessId));
  const sent = await send(world, body);
  expect(sent.status).toBe(303);
  const again = await send(world, body);
  expect(again.headers.get('location')).toBe(sent.headers.get('location'));
  const items = await itemsTitled(world, 'Translation progress');
  expect(items).toHaveLength(1);
  const item = items[0];
  expect(sent.headers.get('location')).toBe(`/harnesses/${world.harnessId}/items/${item?.id}`);
  const made = await requestPages(world, 'Translation progress');
  expect(made).toHaveLength(1);
  expect(made[0]?.id).toBe(item?.pageId);
  expect(made[0]?.jdArea).toBe('80-89');
  expect(made[0]?.bodyMd).toContain('Chapters checked by language');
  expect(made[0]?.frontmatter).toMatchObject({ jd_category: '80', tags: [DASHBOARD_REQUEST_TAG] });
}

async function harnessOf(world: World, harnessId: string): Promise<Harness> {
  const kernel = kernelOn(world.db, seedClock);
  const { cards } = await kernel.views.queues(callerOf(world.rowan), { at: seedClock.now() });
  const found = cards.find((card) => card.harness.id === harnessId)?.harness;
  if (found === undefined) throw new Error('the seeded workflow is not visible');
  return found;
}

async function aRetryResumesAPageMadeBeforeTheEnqueue(world: World): Promise<void> {
  const requestId = crypto.randomUUID();
  const typed = asked(world.harnessId, 'Resumed');
  const harness = await harnessOf(world, world.harnessId);
  const pageId = crypto.randomUUID();
  const made = await createPage(
    world.db,
    world.rowan,
    {
      command: 'create_page',
      requestId,
      pageId,
      type: 'knowledge',
      jdArea: '80-89',
      slug: `dashboard-request-resumed-${pageId.slice(0, 8)}`,
      title: 'Dashboard request: Resumed',
      parentId: null,
      frontmatter: { jd_category: '80', tags: [DASHBOARD_REQUEST_TAG] },
      bodyMd: requestBody(typed, harness),
      status: 'active',
    },
    crypto.randomUUID(),
    new Date(),
  );
  expect(made.ok).toBe(true);
  const sent = await send(world, new URLSearchParams({ requestId, ...typed }));
  expect(sent.status).toBe(303);
  expect(await requestPages(world, 'Resumed')).toHaveLength(1);
  const items = await itemsTitled(world, 'Resumed');
  expect(items.map((item) => item.pageId)).toEqual([pageId]);
}

async function aReplayToAnotherWorkflowIsRefused(world: World): Promise<void> {
  const requestId = crypto.randomUUID();
  const first = await send(world, new URLSearchParams({ requestId, ...asked(world.harnessId) }));
  expect(first.status).toBe(303);
  const moved = await send(world, new URLSearchParams({ requestId, ...asked(world.other) }));
  expect(moved.status).toBe(200);
  expect(noteOf(moved.text)).toContain('already used for a different request or workflow');
  const fresh = documentOf(moved.text).querySelector('input[name="requestId"]');
  expect(fresh?.getAttribute('value')).not.toBe(requestId);
  const items = await itemsTitled(world, 'Translation progress');
  expect(items.map((item) => item.harnessId)).toEqual([world.harnessId]);
  const renamed = await send(
    world,
    new URLSearchParams({ requestId, ...asked(world.harnessId, 'Renamed') }),
  );
  expect(noteOf(renamed.text)).toContain('already used');
  expect(await itemsTitled(world, 'Renamed')).toHaveLength(0);
}

async function malformedFieldsAreRefusedInPlace(world: World): Promise<void> {
  const empty = await send(world, form({ ...asked(world.harnessId, 'Nothing'), ask: '' }));
  expect(noteOf(empty.text)).toContain('Say what the dashboard should show.');
  const odd = await send(world, form({ ...asked(world.harnessId, 'Odd'), context: 'everywhere' }));
  expect(noteOf(odd.text)).toContain('Pick a context from the list.');
  const twice = form(asked(world.harnessId, 'Twice'));
  twice.append('name', 'Twice again');
  expect(noteOf((await send(world, twice)).text)).toContain('sent twice or is too long');
  const long = await send(
    world,
    form({ ...asked(world.harnessId, 'Long'), ask: 'x'.repeat(4001) }),
  );
  expect(noteOf(long.text)).toContain('sent twice or is too long');
  for (const name of ['Nothing', 'Odd', 'Twice', 'Twice again', 'Long']) {
    expect(await requestPages(world, name)).toHaveLength(0);
  }
}

describe.skipIf(!testServer)(
  'New Dashboard: a request handed to a workflow that can build it',
  () => {
    it('offers only workflows the person can add to whose agents can save dashboards', () =>
      inWorld(offersOnlyWorkflowsWithABuilder));
    it('shows a reader of the queue why there is no form and files nothing they post', () =>
      inWorld(aReaderOfTheQueueCannotSend));
    it('files the request as one page and one item, however often it is sent', () =>
      inWorld(requestBecomesOneItemWithItsPage));
    it('resumes a request whose page was made before its enqueue', () =>
      inWorld(aRetryResumesAPageMadeBeforeTheEnqueue));
    it('refuses a request id replayed for another workflow or another request', () =>
      inWorld(aReplayToAnotherWorkflowIsRefused));
    it('refuses empty, unknown, repeated and over-long fields in place', () =>
      inWorld(malformedFieldsAreRefusedInPlace));
  },
);
