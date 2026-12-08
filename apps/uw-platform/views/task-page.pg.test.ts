import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type {
  CheckTaskItemCommand,
  CommentTaskCommand,
  Principal,
  SetPropertyCommand,
} from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { taskComments } from '@uw/db/schema';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import { checkItem, commentTask } from '../collections/task-commands.ts';
import { descriptionRevision } from '../tasks/check-item.ts';
import {
  accepted,
  collectionsAt,
  personWith,
  replyOf,
  requestOf,
  rowIn,
} from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { collectionRowPath, collectionViewPath } from './parts/paths.ts';

const clock = { now: () => collectionsAt };
const allTasks = 'c0110000-0000-4000-8000-000000000103';
const checklist =
  'Point Hyperdrive at the tunnel.\n\n- [x] Create the tunnel\n- [ ] Two green deploys';

type World = {
  readonly db: Database;
  readonly editor: Principal;
  readonly viewer: Principal;
  readonly stranger: Principal;
  readonly other: Principal;
  readonly task: string;
};

async function world(db: Database): Promise<World> {
  await ensureBuiltIns(db, collectionsAt);
  const home = { role: 'viewer', area: '00-09' } as const;
  const editor = await personWith(db, 'casey.vale', [home, { role: 'editor', area: '30-39' }]);
  const viewer = await personWith(db, 'blair.reed', [home, { role: 'viewer', area: '30-39' }]);
  const stranger = await personWith(db, 'dana.cole', [home]);
  const other = await personWith(db, 'eli.park', [home, { role: 'editor', area: '30-39' }]);
  const task = await rowIn(db, editor, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Move staging to the tunnel',
    values: { status: 'in_progress', description: checklist },
  });
  return { db, editor, viewer, stranger, other, task };
}

function inWorld(work: (w: World) => Promise<void>): Promise<void> {
  return withAppDatabase(async (db) => work(await world(db)));
}

async function open(w: World, who: Principal, path: string): Promise<Document> {
  const page = await getHtml(w.db, who.email ?? '', path, {}, clock);
  expect(page.status, path).toBe(200);
  expect(await screenProblems(page.text), path).toEqual([]);
  return new JSDOM(page.text).window.document;
}

function said(taskId: string, bodyMd: string): CommentTaskCommand {
  return {
    command: 'comment_task',
    requestId: randomUUID(),
    commentId: randomUUID(),
    taskId,
    bodyMd,
  };
}

function ticked(
  taskId: string,
  at: { readonly item: number; readonly checked: boolean; readonly revision: string },
): CheckTaskItemCommand {
  return { command: 'check_task_item', requestId: randomUUID(), taskId, ...at };
}

async function shownRevision(w: World): Promise<string> {
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  return (
    document.querySelector('main [data-task-checklist]')?.getAttribute('data-task-revision') ?? ''
  );
}

async function descriptionOf(w: World): Promise<unknown> {
  const rows = await replyOf(w.db, w.editor, 'tasks');
  return rows.rows.find((row) => row.id === w.task)?.values['description'];
}

function rewrite(w: World, description: string): SetPropertyCommand {
  return {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tasks',
    rowId: w.task,
    property: 'description',
    value: description,
  };
}

async function writerMain(w: World): Promise<Element | null> {
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const main = document.querySelector('main');
  expect(main?.querySelector('h1')?.textContent).toBe('Move staging to the tunnel');
  expect(main?.querySelector('summary')?.textContent).toContain('Rename this task');
  expect(main?.querySelector('[aria-label="Properties"]')?.textContent).toContain('Area');
  return main;
}

async function pageForAWriter(w: World) {
  const main = await writerMain(w);
  expect(
    main?.querySelector('button[aria-label="Mark Move staging to the tunnel complete"]'),
  ).not.toBeNull();
  const status = main?.querySelector('fieldset input[name="value"][value="in_progress"]');
  expect(status?.hasAttribute('checked')).toBe(true);
  const boxes = [...(main?.querySelectorAll('[data-task-checklist] input[data-task-item]') ?? [])];
  expect(boxes.map((box) => box.getAttribute('data-task-item'))).toEqual(['0', '1']);
  expect(main?.querySelector('meter')?.getAttribute('value')).toBe('1');
  expect(main?.querySelector('form[data-command="comment_task"]')).not.toBeNull();
}

async function pageForAReader(w: World) {
  const document = await open(w, w.viewer, collectionRowPath('tasks', w.task));
  const main = document.querySelector('main');
  expect(main?.querySelector('[data-task-checklist]')).toBeNull();
  expect(main?.querySelectorAll('input[type="checkbox"][disabled]')).toHaveLength(2);
  expect(main?.querySelector('form[data-command="set_property"]')).toBeNull();
  expect(main?.querySelector('form[data-command="comment_task"]')).not.toBeNull();
}

async function commentsAreKept(w: World) {
  const words = 'First deploy on the tunnel went through.';
  accepted(await commentTask(w.db, said(w.task, words), requestOf(w.viewer)));
  expect(await commentTask(w.db, said(w.task, words), requestOf(w.stranger))).toMatchObject({
    reason: 'row_not_found',
  });
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const comments = [...document.querySelectorAll('main [data-comment]')];
  expect(comments).toHaveLength(1);
  expect(comments[0]?.textContent).toContain('First deploy on the tunnel went through.');
}

async function newestCommentsShown(w: World) {
  const at = collectionsAt.getTime();
  const many = Array.from({ length: 201 }, (_, n) => ({
    id: randomUUID(),
    taskId: w.task,
    author: w.editor.identity,
    bodyMd: `Note ${String(n)}`,
    createdAt: new Date(at - (201 - n) * 60_000),
  }));
  await w.db.insert(taskComments).values(many);
  const latest = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const shown = [...latest.querySelectorAll('main [data-comment]')].map((c) => c.textContent ?? '');
  expect(shown).toHaveLength(200);
  expect(shown.at(-1)).toContain('Note 200');
  expect(shown.some((text) => text.includes('Note 0'))).toBe(false);
  const earlier = [...latest.querySelectorAll('main a')].find(
    (a) => a.textContent === 'Earlier comments',
  );
  const before = await open(w, w.editor, (earlier?.getAttribute('href') ?? '').split('#')[0] ?? '');
  const older = [...before.querySelectorAll('main [data-comment]')].map((c) => c.textContent ?? '');
  expect(older).toHaveLength(1);
  expect(older[0]).toContain('Note 0');
  expect(
    [...before.querySelectorAll('main a')].some((a) => a.textContent === 'Latest comments'),
  ).toBe(true);
}

async function reusedCommentIds(w: World) {
  const first = said(w.task, 'Booked for Tuesday.');
  accepted(await commentTask(w.db, first, requestOf(w.editor)));
  const again = { ...first, requestId: randomUUID() };
  accepted(await commentTask(w.db, again, requestOf(w.editor)));
  const changed = { ...first, requestId: randomUUID(), bodyMd: 'Something else.' };
  expect(await commentTask(w.db, changed, requestOf(w.editor))).toMatchObject({
    reason: 'comment_exists',
  });
  const someoneElse = { ...first, requestId: randomUUID() };
  expect(await commentTask(w.db, someoneElse, requestOf(w.viewer))).toMatchObject({
    reason: 'comment_exists',
  });
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  expect(document.querySelectorAll('main [data-comment]')).toHaveLength(1);
}

async function checklistTicks(w: World) {
  const revision = await shownRevision(w);
  const tick = (item: number, checked: boolean) => ticked(w.task, { item, checked, revision });
  expect(await checkItem(w.db, tick(1, true), requestOf(w.viewer))).toMatchObject({
    reason: 'not_permitted',
  });
  accepted(await checkItem(w.db, tick(1, true), requestOf(w.editor)));
  expect(await checkItem(w.db, tick(1, false), requestOf(w.editor))).toMatchObject({
    reason: 'stale_version',
  });
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  expect(document.querySelector('main meter')?.getAttribute('value')).toBe('2');
}

async function staleListRefused(w: World) {
  accepted(await setProperty(w.db, rewrite(w, '- [ ] Alpha\n- [ ] Beta'), requestOf(w.editor)));
  const revision = await shownRevision(w);
  const inserted = '- [ ] Gamma\n- [ ] Alpha\n- [ ] Beta';
  accepted(await setProperty(w.db, rewrite(w, inserted), requestOf(w.other)));
  const tick = ticked(w.task, { item: 1, checked: true, revision });
  expect(await checkItem(w.db, tick, requestOf(w.editor))).toMatchObject({
    reason: 'stale_version',
  });
  expect(await descriptionOf(w)).toBe(inserted);
}

async function forgedTickRefused(w: World) {
  const footnote = 'See[^1]\n\n[^1]: - [ ] in footnote\n\n- [ ] real';
  accepted(await setProperty(w.db, rewrite(w, footnote), requestOf(w.editor)));
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  expect(document.querySelector('main [data-task-checklist]')).toBeNull();
  const revision = await descriptionRevision(footnote);
  const tick = ticked(w.task, { item: 0, checked: true, revision });
  expect(await checkItem(w.db, tick, requestOf(w.editor))).toMatchObject({
    reason: 'malformed_command',
  });
  expect(await descriptionOf(w)).toBe(footnote);
}

async function longListUntickable(w: World) {
  const long = Array.from({ length: 501 }, (_, n) => `- [ ] step ${String(n)}`).join('\n');
  accepted(await setProperty(w.db, rewrite(w, long), requestOf(w.editor)));
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  expect(document.querySelector('main [data-task-checklist]')).toBeNull();
  expect(document.querySelector('main [data-task-item]')).toBeNull();
  expect(document.querySelector('main')?.textContent).toContain('cannot be ticked here');
}

async function panelBesideTheList(w: World) {
  const list = await open(w, w.editor, collectionViewPath('tasks', allTasks));
  const link = [...list.querySelectorAll('main table a')].find(
    (a) => a.textContent === 'Move staging to the tunnel',
  );
  const href = link?.getAttribute('href') ?? '';
  expect(href).toBe(collectionViewPath('tasks', allTasks, `?peek=${w.task}`));
  const peeked = await open(w, w.editor, href);
  const panel = peeked.querySelector(`main [data-peek="task-${w.task}"]`);
  expect(panel?.querySelector('h2')?.textContent).toBe('Move staging to the tunnel');
  const full = panel?.querySelector('a[aria-label="Open full page"]');
  expect(full?.getAttribute('href')).toBe(collectionRowPath('tasks', w.task));
  expect(panel?.querySelector('form[data-command="comment_task"]')).not.toBeNull();
}

async function areaCodeAbove(w: World) {
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const eyebrow = document.querySelector('main p.font-mono');
  expect(eyebrow?.textContent).toBe('30-39');
}

async function historyLast(w: World) {
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const main = document.querySelector('main');
  const headings = [...(main?.querySelectorAll('h2') ?? [])].map((h) => h.textContent);
  expect(headings.indexOf('History')).toBeGreaterThan(headings.indexOf('Comments'));
  expect(main?.querySelector('aside')?.textContent).not.toContain('Created by');
}

async function emptyTextShowsADash(w: World) {
  await setProperty(
    w.db,
    { ...rewrite(w, ''), property: 'source', value: '' },
    requestOf(w.editor),
  );
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const terms = [...document.querySelectorAll('main aside dt')];
  const source = terms.find((term) => term.textContent === 'Source');
  expect(source?.nextElementSibling?.textContent).toContain('—');
}

describe.skipIf(!testServer)('the task page', () => {
  it('shows a writer the title to rename, the check, the status, the checklist and comments', () =>
    inWorld(pageForAWriter));
  it('shows a reader the same task with nothing to change but a comment to add', () =>
    inWorld(pageForAReader));
  it('keeps comments from anyone who can read the task, and refuses anyone who cannot', () =>
    inWorld(commentsAreKept));
  it('shows the newest comments, oldest first, with a way back to earlier ones', () =>
    inWorld(newestCommentsShown));
  it('accepts a resent comment and refuses a comment id used for anything else', () =>
    inWorld(reusedCommentIds));
  it('ticks a checklist item in the description for a writer only, once', () =>
    inWorld(checklistTicks));
  it('refuses a tick made on a checklist someone changed after it was shown', () =>
    inWorld(staleListRefused));
  it('refuses a tick on a checklist the page will not let anyone tick', () =>
    inWorld(forgedTickRefused));
  it('turns ticking off for a checklist longer than the command can name', () =>
    inWorld(longListUntickable));
  it('opens a task from a list in a side panel, with a way to the full page', () =>
    inWorld(panelBesideTheList));
  it('names the area above the title by its code alone, as a page names its JD ID', () =>
    inWorld(areaCodeAbove));
  it('keeps who made and changed the task after the comments, out of the properties', () =>
    inWorld(historyLast));
  it('shows an empty text property as a dash, as it does every other empty property', () =>
    inWorld(emptyTextShowsADash));
});
