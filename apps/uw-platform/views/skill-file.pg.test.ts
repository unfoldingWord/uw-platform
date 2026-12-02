import { and, eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { createApp } from '../app.tsx';
import { createAccessFixture, fixtureAccessEnv } from '../testing/access-keys.ts';
import { person } from '../testing/commands.ts';
import { postgresDeps, testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, getWithBindings, postForm } from '../testing/views.ts';

const ORIGIN = { origin: 'http://localhost' };
const AREA = '00-09';
const SKILL = '00000000-0000-4000-8000-000000005e01';
const LEARNING = '00000000-0000-4000-8000-000000005e02';
const HIDDEN = '00000000-0000-4000-8000-000000005e03';
const file =
  '---\nname: write-notes\ndescription: Draft the meeting notes.\n---\n\n# Notes\n\nDo it.\n';

type World = { readonly db: Database; readonly editor: string; readonly viewer: string };

async function inWorld(work: (world: World) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db) => {
    const editor = await person(db, 'skill-file-editor', 'editor', AREA);
    const viewer = await person(db, 'skill-file-viewer', 'viewer', '20-29');
    const skill = { name: 'write-notes', description: 'Draft the meeting notes.' };
    const base = { status: 'active' as const, jdArea: AREA, bodyMd: '# Notes\n\nDo it.\n' };
    await seedPage(db, {
      ...base,
      id: SKILL,
      type: 'skill',
      slug: 'write-notes',
      title: 'Write notes',
      frontmatter: skill,
    });
    const facts = { confidence: 'observed', as_of: '2026-11-01', review_by: null, supersedes: [] };
    await seedPage(db, {
      ...base,
      id: LEARNING,
      type: 'learning',
      slug: 'a-learning',
      title: 'A learning',
      frontmatter: facts,
    });
    await seedPage(db, {
      ...base,
      id: HIDDEN,
      type: 'skill',
      slug: 'hidden-skill',
      title: 'Hidden skill',
      jdArea: '30-39',
      frontmatter: skill,
    });
    await work({ db, editor: editor.email, viewer: viewer.email });
  });
}

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

async function exported(world: World): Promise<void> {
  const page = await getHtml(world.db, world.editor, `/pages/${SKILL}`);
  const link = documentOf(page.text).querySelector('main [data-skill-file] a');
  expect(link?.textContent?.trim()).toBe('Download SKILL.md');
  expect(link?.getAttribute('href')).toBe(`/api/pages/${SKILL}/skill`);
  const got = await getWithBindings(world.db, world.editor, `/api/pages/${SKILL}/skill`, {});
  expect(got.status).toBe(200);
  expect(got.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
  expect(got.headers.get('content-disposition')).toBe('attachment; filename="SKILL.md"');
  expect(new TextDecoder().decode(got.bytes)).toBe(file);
  const learning = await getWithBindings(
    world.db,
    world.editor,
    `/api/pages/${LEARNING}/skill`,
    {},
  );
  expect(learning.status).toBe(400);
  const hidden = await getWithBindings(world.db, world.viewer, `/api/pages/${SKILL}/skill`, {});
  expect(hidden.status).toBe(404);
  const learningPage = await getHtml(world.db, world.editor, `/pages/${LEARNING}`);
  expect(documentOf(learningPage.text).querySelector('main [data-skill-file]')).toBeNull();
}

async function importScreen(world: World): Promise<void> {
  const page = await getHtml(world.db, world.editor, '/wiki/skills/new');
  expect(page.status).toBe(200);
  expect(await screenProblems(page.text)).toEqual([]);
  const form = documentOf(page.text).querySelector('main form[action="/wiki/skills/new"]');
  expect(form?.getAttribute('enctype')).toBe('multipart/form-data');
  expect(form?.querySelector('input[type="file"][name="upload"]')).not.toBeNull();
  const shut = await getHtml(world.db, world.viewer, '/wiki/skills/new');
  expect(documentOf(shut.text).querySelector('main form[action="/wiki/skills/new"]')).toBeNull();
}

function posted(text: string): URLSearchParams {
  return new URLSearchParams({ requestId: crypto.randomUUID(), jdArea: AREA, skillMd: text });
}

async function importedSuggested(world: World): Promise<void> {
  const done = await postForm(world.db, world.editor, '/wiki/skills/new', posted(file), ORIGIN);
  expect(done.status).toBe(303);
  const [made] = await world.db
    .select()
    .from(pages)
    .where(and(eq(pages.type, 'skill'), eq(pages.status, 'suggested')));
  expect(made).toMatchObject({
    jdArea: AREA,
    title: 'write-notes',
    frontmatter: { name: 'write-notes', description: 'Draft the meeting notes.' },
    bodyMd: '# Notes\n\nDo it.\n',
  });
  expect(done.headers.get('location')).toBe(`/pages/${made?.id ?? ''}?saved=1`);
}

async function importRefusals(world: World): Promise<void> {
  const extra = file.replace('---\n\n', 'license: MIT\n---\n\n');
  const refused = await postForm(world.db, world.editor, '/wiki/skills/new', posted(extra), ORIGIN);
  expect(refused.status).toBe(200);
  const note = documentOf(refused.text).querySelector('main [role="note"]')?.textContent ?? '';
  expect(note).toContain('Skill field unsupported');
  expect(note).toContain('license');
  const bare = await postForm(
    world.db,
    world.editor,
    '/wiki/skills/new',
    posted('# Notes'),
    ORIGIN,
  );
  expect(documentOf(bare.text).querySelector('main [role="note"]')?.textContent).toContain(
    'Skill file unreadable',
  );
  const made = await world.db.select().from(pages).where(eq(pages.status, 'suggested'));
  expect(made).toEqual([]);
}

async function postMultipart(
  world: World,
  upload: string,
  pasted = '',
  padding = '',
): Promise<Response> {
  const keys = await createAccessFixture();
  const token = await keys.sign({ email: world.editor });
  const body = new FormData();
  body.set('requestId', crypto.randomUUID());
  body.set('jdArea', AREA);
  body.set('skillMd', pasted);
  body.set('upload', new File([upload], 'SKILL.md', { type: 'text/markdown' }));
  if (padding !== '') body.set('padding', padding);
  return createApp(postgresDeps(world.db, keys)).request(
    '/wiki/skills/new',
    { method: 'POST', headers: { 'cf-access-jwt-assertion': token, ...ORIGIN }, body },
    fixtureAccessEnv,
  );
}

async function uploadedFile(world: World): Promise<void> {
  const response = await postMultipart(world, file);
  expect(response.status).toBe(303);
  const made = await world.db.select().from(pages).where(eq(pages.status, 'suggested'));
  expect(made.map((page) => page.title)).toEqual(['write-notes']);
}

const MEGABYTE = 1_000_000;

async function refusedTooLarge(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text.length).toBeLessThan(MEGABYTE / 10);
  const note = documentOf(text).querySelector('main [role="note"]')?.textContent ?? '';
  expect(note).toContain('File too large');
}

async function oversizedRefused(world: World): Promise<void> {
  const padding = 'x'.repeat(MEGABYTE);
  await refusedTooLarge(await postMultipart(world, `${file}${padding}`));
  await refusedTooLarge(await postMultipart(world, '', `${file}${padding}`));
  const huge = 'y'.repeat(3 * MEGABYTE);
  await refusedTooLarge(await postMultipart(world, huge, huge));
  await refusedTooLarge(await postMultipart(world, file, '', huge));
  const made = await world.db.select().from(pages).where(eq(pages.status, 'suggested'));
  expect(made).toEqual([]);
}

describe.skipIf(!testServer)('a skill page as a SKILL.md file', () => {
  it('PE-18 a skill page downloads as SKILL.md under the page read check', () => inWorld(exported));

  it('PE-18 the New Skill screen renders for an area writer only', () => inWorld(importScreen));

  it('PE-18 a pasted SKILL.md becomes a suggested skill page', () => inWorld(importedSuggested));

  it('PE-18 an uploaded SKILL.md becomes a suggested skill page', () => inWorld(uploadedFile));

  it('PE-18 a file or a request over the size limit is refused in place, without echoing it back', () =>
    inWorld(oversizedRefused));

  it('PE-18 a file with a key the page does not keep, or no frontmatter, is refused in place', () =>
    inWorld(importRefusals));
});
