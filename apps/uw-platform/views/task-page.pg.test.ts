import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { CheckTaskItemCommand, CommentTaskCommand, Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { checkItem, commentTask } from '../collections/task-commands.ts';
import { accepted, collectionsAt, personWith, requestOf, rowIn } from '../testing/collections.ts';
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
  readonly task: string;
};

async function world(db: Database): Promise<World> {
  await ensureBuiltIns(db, collectionsAt);
  const home = { role: 'viewer', area: '00-09' } as const;
  const editor = await personWith(db, 'casey.vale', [home, { role: 'editor', area: '30-39' }]);
  const viewer = await personWith(db, 'blair.reed', [home, { role: 'viewer', area: '30-39' }]);
  const stranger = await personWith(db, 'dana.cole', [home]);
  const task = await rowIn(db, editor, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Move staging to the tunnel',
    values: { status: 'in_progress', description: checklist },
  });
  return { db, editor, viewer, stranger, task };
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

function ticked(taskId: string, item: number, checked: boolean): CheckTaskItemCommand {
  return { command: 'check_task_item', requestId: randomUUID(), taskId, item, checked };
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

async function checklistTicks(w: World) {
  const tick = (item: number, checked: boolean) => ticked(w.task, item, checked);
  expect(await checkItem(w.db, tick(1, true), requestOf(w.viewer))).toMatchObject({
    reason: 'not_permitted',
  });
  accepted(await checkItem(w.db, tick(1, true), requestOf(w.editor)));
  expect(await checkItem(w.db, tick(1, true), requestOf(w.editor))).toMatchObject({
    reason: 'stale_version',
  });
  const document = await open(w, w.editor, collectionRowPath('tasks', w.task));
  expect(document.querySelector('main meter')?.getAttribute('value')).toBe('2');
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

describe.skipIf(!testServer)('the task page', () => {
  it('shows a writer the title to rename, the check, the status, the checklist and comments', () =>
    inWorld(pageForAWriter));
  it('shows a reader the same task with nothing to change but a comment to add', () =>
    inWorld(pageForAReader));
  it('keeps comments from anyone who can read the task, and refuses anyone who cannot', () =>
    inWorld(commentsAreKept));
  it('ticks a checklist item in the description for a writer only, once', () =>
    inWorld(checklistTicks));
  it('opens a task from a list in a side panel, with a way to the full page', () =>
    inWorld(panelBesideTheList));
});
