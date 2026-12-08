import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { platformPageSlug } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pages, pageVersions } from '@uw/db/schema';
import { seedPlatformPage } from '@uw/db/test-seed';
import { capabilitiesOn } from '../pages/capabilities.ts';
import { confirmPage } from '../pages/confirm.ts';
import { createPage, readPage, updatePage } from '../pages/store.ts';
import { kernelOn, personOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  accepted,
  callerOf,
  command,
  rowan,
  softwareHarness,
  type Scene,
} from '../testing/commands.ts';
import { getHtml } from '../testing/views.ts';
import { controlsPath } from '../views/parts/paths.ts';

const ROWAN_EMAIL = 'rowan.test@unfoldingword.org';
const AREA = '80-89';
const REPOSITORY = 'unfoldingWord/uw-platform';
const OTHER = 'unfoldingWord/uw-other';

const platformRow = and(
  eq(pages.jdArea, AREA),
  eq(pages.slug, platformPageSlug),
  eq(pages.type, 'platform'),
);

async function withoutList(db: Database): Promise<Scene> {
  const scene = await softwareHarness(db);
  const [row] = await db.select({ id: pages.id }).from(pages).where(platformRow);
  if (row !== undefined) {
    await db.delete(pageVersions).where(eq(pageVersions.pageId, row.id));
    await db.delete(pages).where(eq(pages.id, row.id));
  }
  return scene;
}

async function stateOf(db: Database, harnessId: string) {
  const kernel = kernelOn(db, { now: () => new Date() });
  const view = accepted(await kernel.views.stageControls(callerOf(await rowan(db)), { harnessId }));
  return view.dispatch;
}

async function platformPage(db: Database) {
  const [row] = await db.select().from(pages).where(platformRow);
  return row;
}

async function versionsOf(db: Database, pageId: string): Promise<number> {
  const rows = await db.select().from(pageVersions).where(eq(pageVersions.pageId, pageId));
  return rows.length;
}

function allow(db: Database, harnessId: string, allowed: boolean, email = ROWAN_EMAIL) {
  const body = { requestId: randomUUID(), allowed };
  return command(db, { email }, harnessId, 'set_dispatch_allowed', body);
}

async function createsTheList(db: Database): Promise<void> {
  const scene = await withoutList(db);
  expect(await stateOf(db, scene.harnessId)).toMatchObject({
    repository: REPOSITORY,
    state: 'not_allowed',
    pageId: null,
  });
  const sent = await allow(db, scene.harnessId, true);
  expect(sent.body).toMatchObject({ status: 'accepted' });
  const page = await platformPage(db);
  expect(page).toMatchObject({
    status: 'active',
    title: 'Platform',
    frontmatter: { dispatch_allowed: [REPOSITORY] },
  });
  expect(await stateOf(db, scene.harnessId)).toMatchObject({ state: 'allowed' });
  expect(await stateOf(db, scene.otherHarnessId)).toMatchObject({ state: 'not_allowed' });
  const again = await allow(db, scene.harnessId, true);
  expect(again.body).toMatchObject({ status: 'accepted' });
  expect(await versionsOf(db, page?.id ?? '')).toBe(1);
}

async function removesOnlyItsOwn(db: Database): Promise<void> {
  const scene = await softwareHarness(db);
  expect(await stateOf(db, scene.harnessId)).toMatchObject({ state: 'allowed' });
  const sent = await allow(db, scene.harnessId, false);
  expect(sent.body).toMatchObject({ status: 'accepted' });
  const page = await platformPage(db);
  expect(page?.frontmatter).toEqual({ dispatch_allowed: [OTHER] });
  expect(await stateOf(db, scene.harnessId)).toMatchObject({ state: 'not_allowed' });
  expect(await stateOf(db, scene.otherHarnessId)).toMatchObject({ state: 'allowed' });
  const back = await allow(db, scene.harnessId, true);
  expect(back.body).toMatchObject({ status: 'accepted' });
  expect((await platformPage(db))?.frontmatter).toEqual({ dispatch_allowed: [OTHER, REPOSITORY] });
}

async function leavesASuggestedListAlone(db: Database): Promise<void> {
  const scene = await withoutList(db);
  await seedPlatformPage(db, { id: randomUUID(), jdArea: AREA, repositories: [OTHER] });
  await db.update(pages).set({ status: 'suggested' }).where(platformRow);
  const page = await platformPage(db);
  expect(await stateOf(db, scene.harnessId)).toMatchObject({
    state: 'list_not_active',
    pageId: page?.id,
  });
  const sent = await allow(db, scene.harnessId, true);
  expect(sent.body).toMatchObject({ status: 'error', reason: 'not_permitted' });
  expect((await platformPage(db))?.frontmatter).toEqual({ dispatch_allowed: [OTHER] });
}

async function refusesAnEditor(db: Database): Promise<void> {
  const scene = await withoutList(db);
  const sent = await allow(db, scene.harnessId, true, scene.editor.email);
  expect(sent.body).toMatchObject({ status: 'error', reason: 'not_permitted' });
  expect(await platformPage(db)).toBeUndefined();
}

async function controlsShowTheSwitch(db: Database): Promise<void> {
  const scene = await withoutList(db);
  const at = { now: () => new Date() };
  const path = controlsPath(scene.harnessId);
  const before = await getHtml(db, ROWAN_EMAIL, path, {}, at);
  const document = new JSDOM(before.text).window.document;
  const row = document.querySelector('[data-switch="dispatch"]');
  expect(row?.getAttribute('data-state')).toBe('off');
  expect(document.body.textContent).toContain(`Agents may work on ${REPOSITORY}`);
  const form = document.querySelector('form[data-command="set_dispatch_allowed"]');
  expect(form?.querySelector('input[name="allowed"]')?.getAttribute('value')).toBe('true');
  await allow(db, scene.harnessId, true);
  const after = new JSDOM((await getHtml(db, ROWAN_EMAIL, path, {}, at)).text).window.document;
  expect(after.querySelector('[data-switch="dispatch"]')?.getAttribute('data-state')).toBe('on');
  const viewer = await getHtml(db, scene.viewer.email, path, {}, at);
  const seen = new JSDOM(viewer.text).window.document;
  expect(seen.querySelector('[data-switch="dispatch"]')?.getAttribute('data-state')).toBe('on');
  expect(seen.querySelector('form[data-command="set_dispatch_allowed"]')).toBeNull();
}

async function controlsLinkASuggestedList(db: Database): Promise<void> {
  const scene = await withoutList(db);
  await seedPlatformPage(db, { id: randomUUID(), jdArea: AREA, repositories: [OTHER] });
  await db.update(pages).set({ status: 'suggested' }).where(platformRow);
  const page = await platformPage(db);
  const html = await getHtml(
    db,
    ROWAN_EMAIL,
    controlsPath(scene.harnessId),
    {},
    {
      now: () => new Date(),
    },
  );
  const document = new JSDOM(html.text).window.document;
  expect(document.querySelector('form[data-command="set_dispatch_allowed"]')).toBeNull();
  expect(document.body.textContent).toContain('waiting for a person to confirm it');
  expect(document.querySelector(`a[href="/pages/${page?.id ?? ''}"]`)).not.toBeNull();
}

type Editor = Awaited<ReturnType<typeof personOn>>;
type PlatformRow = NonNullable<Awaited<ReturnType<typeof platformPage>>>;

function editorCreates(db: Database, editor: Editor, at: Date) {
  const command = {
    command: 'create_page' as const,
    requestId: randomUUID(),
    pageId: randomUUID(),
    type: 'platform',
    jdArea: AREA,
    slug: platformPageSlug,
    title: 'Platform',
    parentId: null,
    frontmatter: { dispatch_allowed: [REPOSITORY] },
    bodyMd: 'Listed by an editor.',
    status: 'suggested' as const,
  };
  return createPage(db, editor, command, randomUUID(), at);
}

function editorSaves(db: Database, editor: Editor, page: PlatformRow, at: Date) {
  const command = {
    command: 'update_page' as const,
    requestId: randomUUID(),
    pageId: page.id,
    expectedVersion: page.version,
    slug: page.slug,
    title: page.title,
    parentId: null,
    frontmatter: { dispatch_allowed: [REPOSITORY, OTHER] },
    bodyMd: page.bodyMd,
    status: 'active' as const,
  };
  return updatePage(db, editor, command, randomUUID(), at);
}

function editorConfirms(db: Database, editor: Editor, page: PlatformRow, at: Date) {
  const command = {
    command: 'confirm_page' as const,
    requestId: randomUUID(),
    pageId: page.id,
    expectedVersion: page.version,
  };
  return confirmPage(db, editor, command, randomUUID(), at);
}

async function editorCannotUseThePageApi(db: Database): Promise<void> {
  const scene = await withoutList(db);
  const at = new Date();
  const editor = await personOn(db, scene.editor.id, scene.editor.email, at);
  const notPermitted = { ok: false, reason: 'not_permitted' };
  expect(await editorCreates(db, editor, at)).toMatchObject(notPermitted);
  await allow(db, scene.harnessId, true);
  const page = await platformPage(db);
  if (page === undefined) throw new Error('the switch made no platform page');
  expect(await editorSaves(db, editor, page, at)).toMatchObject(notPermitted);
  const shown = await readPage(db, editor, page.id, at);
  if (shown === null) throw new Error('the editor cannot read the platform page');
  expect(capabilitiesOn(editor, shown, at)).toMatchObject({ canEdit: false, canRetire: false });
  await db.update(pages).set({ status: 'suggested' }).where(platformRow);
  expect(await editorConfirms(db, editor, page, at)).toMatchObject(notPermitted);
  expect((await platformPage(db))?.frontmatter).toEqual({ dispatch_allowed: [REPOSITORY] });
}

describe.skipIf(!testServer)(
  "#295 an admin allows agents to work on the workflow's repository",
  () => {
    it('turning it on with no list makes the area list, active, with the repository; again changes nothing', () =>
      withAppDatabase(createsTheList));

    it('turning it off removes only this workflow repository, and on adds it back', () =>
      withAppDatabase(removesOnlyItsOwn));

    it('refuses to change a list waiting for confirmation, and the view says so', () =>
      withAppDatabase(leavesASuggestedListAlone));

    it('refuses an editor not_permitted', () => withAppDatabase(refusesAnEditor));

    it('refuses an editor every page path to the list: create, save, confirm, and offers no edit', () =>
      withAppDatabase(editorCannotUseThePageApi));

    it('shows the switch on Stages & Controls, offers the admin the opposite, and a viewer only the state', () =>
      withAppDatabase(controlsShowTheSwitch));

    it('links a list waiting for confirmation instead of offering the switch', () =>
      withAppDatabase(controlsLinkASuggestedList));
  },
);
