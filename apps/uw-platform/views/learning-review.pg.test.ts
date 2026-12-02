import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { seedPage, type SeedPage } from '@uw/db/test-seed';
import { person } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, postForm } from '../testing/views.ts';

const ORIGIN = { origin: 'http://localhost' };
const AREA = '00-09';
const PAGE = {
  stale: '00000000-0000-4000-8000-000000005d01',
  fresh: '00000000-0000-4000-8000-000000005d02',
  suggested: '00000000-0000-4000-8000-000000005d03',
  skill: '00000000-0000-4000-8000-000000005d04',
};
const staleFacts = {
  confidence: 'assumed',
  as_of: '2026-01-01',
  review_by: '2026-04-01',
  supersedes: [],
};

type World = { readonly db: Database; readonly editor: string; readonly viewer: string };

function seeded(id: string, title: string, change: Partial<SeedPage>): SeedPage {
  return {
    id,
    type: 'learning',
    status: 'active',
    jdArea: AREA,
    slug: `review-view-${id.slice(-4)}`,
    title,
    bodyMd: 'What we learned.',
    frontmatter: staleFacts,
    ...change,
  };
}

async function inWorld(work: (world: World) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db) => {
    const editor = await person(db, 'review-view-editor', 'editor', AREA);
    const viewer = await person(db, 'review-view-viewer', 'viewer', AREA);
    await seedPage(db, seeded(PAGE.stale, 'Volunteers answer within a week', {}));
    const fresh = { ...staleFacts, confidence: 'observed', review_by: '2099-01-01' };
    await seedPage(db, seeded(PAGE.fresh, 'Reviews take two days', { frontmatter: fresh }));
    await seedPage(db, seeded(PAGE.suggested, 'Drafts land on Friday', { status: 'suggested' }));
    const skill = { name: 'write-notes', description: 'Draft the meeting notes.' };
    await seedPage(
      db,
      seeded(PAGE.skill, 'Write notes', { type: 'skill', status: 'suggested', frontmatter: skill }),
    );
    await work({ db, editor: editor.email, viewer: viewer.email });
  });
}

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

async function shown(world: World, pageId: string, email = world.editor, query = '') {
  const page = await getHtml(world.db, email, `/pages/${pageId}${query}`);
  expect(page.status).toBe(200);
  expect(await screenProblems(page.text)).toEqual([]);
  return documentOf(page.text);
}

function buttons(document: Document): readonly string[] {
  return [...document.querySelectorAll('main [data-learning-review] button')].map(
    (button) => button.textContent?.trim() ?? '',
  );
}

async function staleShowsBoth(world: World): Promise<void> {
  const stale = await shown(world, PAGE.stale);
  expect(buttons(stale)).toEqual(['Still holds', 'Retire']);
  const fresh = await shown(world, PAGE.fresh);
  expect(buttons(fresh)).toEqual(['Retire']);
  expect(fresh.querySelector('main [data-learning-review] details:not([open])')).not.toBeNull();
  expect(buttons(await shown(world, PAGE.stale, world.viewer))).toEqual([]);
  const refused = await shown(world, PAGE.stale, world.editor, '?refused=stale_version');
  expect(refused.querySelector('main [data-learning-review]')?.textContent).toContain(
    'Not saved: Stale version.',
  );
}

async function formSaves(world: World): Promise<void> {
  const form = (verdict: string) =>
    new URLSearchParams({ requestId: crypto.randomUUID(), expectedVersion: '1', verdict });
  const held = await postForm(
    world.db,
    world.editor,
    `/pages/${PAGE.stale}/learning`,
    form('holds'),
    ORIGIN,
  );
  expect(held.status).toBe(303);
  expect(held.headers.get('location')).toBe(`/pages/${PAGE.stale}?saved=2`);
  const [row] = await world.db.select().from(pages).where(eq(pages.id, PAGE.stale));
  expect(row?.frontmatter).toMatchObject({ confidence: 'confirmed' });
  const again = await postForm(
    world.db,
    world.editor,
    `/pages/${PAGE.stale}/learning`,
    form('retire'),
    ORIGIN,
  );
  expect(again.headers.get('location')).toBe(`/pages/${PAGE.stale}?refused=stale_version`);
  const retired = await postForm(
    world.db,
    world.editor,
    `/pages/${PAGE.fresh}/learning`,
    form('retire'),
    ORIGIN,
  );
  expect(retired.headers.get('location')).toBe(`/pages/${PAGE.fresh}?saved=2`);
}

async function confirmShownForLearningAndSkill(world: World): Promise<void> {
  for (const pageId of [PAGE.suggested, PAGE.skill]) {
    const document = await shown(world, pageId);
    const form = document.querySelector(`main form[action="/pages/${pageId}/confirm"]`);
    expect(form?.querySelector('button')?.textContent?.trim()).toBe('Confirm');
    const read = await shown(world, pageId, world.viewer);
    expect(read.querySelector(`main form[action="/pages/${pageId}/confirm"]`)).toBeNull();
  }
}

async function drillThroughLinks(world: World): Promise<void> {
  const page = await getHtml(world.db, world.editor, '/health/stale_learnings');
  expect(page.status).toBe(200);
  expect(await screenProblems(page.text)).toEqual([]);
  const links = [...documentOf(page.text).querySelectorAll('main table a')];
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Volunteers answer within a week', `/pages/${PAGE.stale}`],
    ['Drafts land on Friday', `/pages/${PAGE.suggested}`],
  ]);
  const document = documentOf(page.text);
  const heads = [...document.querySelectorAll('main table thead th')];
  const column = heads.findIndex((head) => head.textContent?.toLowerCase() === 'review by');
  const dates = [...document.querySelectorAll('main table tbody tr')].map(
    (row) => row.querySelectorAll('td')[column],
  );
  expect(dates.length).toBeGreaterThan(0);
  expect(dates.every((cell) => cell?.classList.contains('whitespace-nowrap'))).toBe(true);
}

describe.skipIf(!testServer)('a person acts on institutional memory from its pages', () => {
  it('PE-17 a stale active learning shows Still holds and Retire to its writer, a fresh one Retire on intent', () =>
    inWorld(staleShowsBoth));

  it('PE-17 the Still holds and Retire forms save at the version read and refuse a stale one', () =>
    inWorld(formSaves));

  it('PE-8 a suggested learning or skill shows the Confirm control to its writer', () =>
    inWorld(confirmShownForLearningAndSkill));

  it('PE-17 the stale learnings drill-through links each row to its learning and keeps each date on one line', () =>
    inWorld(drillThroughLinks));
});
