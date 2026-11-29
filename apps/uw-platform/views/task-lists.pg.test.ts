import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { tasks } from '@uw/db/schema';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { createTask } from '../tasks/store.ts';
import { collectionsAt, personWith, rowIn } from '../testing/collections.ts';
import { agentOf } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { collectionRowPath, collectionViewPath, homePath } from './parts/paths.ts';

const clock = { now: () => collectionsAt };
const myTasks = 'c0110000-0000-4000-8000-000000000101';
const allTasks = 'c0110000-0000-4000-8000-000000000103';

type World = {
  readonly db: Database;
  readonly editor: Principal;
  readonly viewer: Principal;
  readonly task: string;
};

async function world(db: Database): Promise<World> {
  await ensureBuiltIns(db, collectionsAt);
  const home = { role: 'viewer', area: '00-09' } as const;
  const editor = await personWith(db, 'casey.vale', [
    home,
    { role: 'editor', area: '30-39' },
    { role: 'editor', area: '60-69' },
  ]);
  const viewer = await personWith(db, 'blair.reed', [home, { role: 'viewer', area: '30-39' }]);
  const task = await rowIn(db, editor, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Renew the certificates',
    values: { tags: ['infra'] },
  });
  return { db, editor, viewer, task };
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

async function assigneesOf(db: Database, taskId: string): Promise<readonly string[]> {
  const [row] = await db.select({ who: tasks.assignees }).from(tasks).where(eq(tasks.id, taskId));
  return row?.who ?? [];
}

async function assignedToTheCreator(w: World) {
  expect(await assigneesOf(w.db, w.task)).toEqual([w.editor.personId]);
  const kept = await rowIn(w.db, w.editor, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Nobody yet',
    values: { assignees: [] },
  });
  expect(await assigneesOf(w.db, kept)).toEqual([]);
  const suggested = {
    taskId: randomUUID(),
    jdArea: '30-39',
    title: 'Book the venue',
    pageId: null,
    due: null,
  };
  const made = await createTask(
    w.db,
    agentOf(w.editor, 'laptop'),
    suggested,
    randomUUID(),
    collectionsAt,
  );
  expect(made.ok).toBe(true);
  expect(await assigneesOf(w.db, suggested.taskId)).toEqual([w.editor.personId]);
}

function pickers(row: Element | undefined): readonly string[] {
  return [...(row?.querySelectorAll('button[popovertarget]') ?? [])].map(
    (button) => button.getAttribute('aria-label') ?? '',
  );
}

async function everyColumnChanges(w: World) {
  const document = await open(w, w.editor, collectionViewPath('tasks', allTasks));
  const row = [...document.querySelectorAll('main tbody tr')].find((each) =>
    (each.textContent ?? '').includes('Renew the certificates'),
  );
  const labels = pickers(row);
  for (const name of ['task', 'assignees', 'tags', 'area', 'project']) {
    expect(labels).toContain(`Change ${name} of Renew the certificates`);
  }
  for (const name of ['status', 'priority', 'due']) {
    expect(row?.querySelector(`input[name="property"][value="${name}"]`)).not.toBeNull();
  }
  const area = row?.querySelector('input[name="value"][list]');
  const listed = document.getElementById(area?.getAttribute('list') ?? '');
  const offered = [...(listed?.querySelectorAll('option') ?? [])].map((o) =>
    o.getAttribute('value'),
  );
  expect(offered).toEqual(['30-39', '60-69']);
  const read = await open(w, w.viewer, collectionViewPath('tasks', allTasks));
  expect(read.querySelector('main tbody button[popovertarget]')).toBeNull();
}

function quickAdd(document: Document): Element | undefined {
  return [...document.querySelectorAll('main form[data-command="create_row"]')].find((form) =>
    (form.textContent ?? '').includes('Add task'),
  );
}

async function quickAddInLists(w: World) {
  const document = await open(w, w.editor, collectionViewPath('tasks', myTasks));
  const form = quickAdd(document);
  expect(form?.textContent).toContain('Assigned to you');
  const area = form?.querySelector('select[name="jdArea"] option[selected]');
  expect(area?.getAttribute('value')).toBe('30-39');
  const read = await open(w, w.viewer, collectionViewPath('tasks', myTasks));
  expect(quickAdd(read)).toBeUndefined();
}

async function tasksOnTheirProject(w: World) {
  const project = await rowIn(w.db, w.editor, {
    collection: 'project',
    jdArea: '30-39',
    title: 'Platform hosting',
  });
  await rowIn(w.db, w.editor, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Retire the bastion',
    values: { project },
  });
  const document = await open(w, w.editor, collectionRowPath('project', project));
  const lines = document.querySelector('main ul[aria-label="Open tasks"]');
  expect(lines?.textContent).toContain('Retire the bastion');
  expect(
    lines?.querySelector('button[aria-label="Mark Retire the bastion complete"]'),
  ).not.toBeNull();
  const form = quickAdd(document);
  expect(form?.querySelector('input[name="values.project"]')?.getAttribute('value')).toBe(project);
}

async function suggestedOnToday(w: World) {
  const suggested = {
    taskId: randomUUID(),
    jdArea: '30-39',
    title: 'Follow up on the partner visit',
    pageId: null,
    due: null,
  };
  await createTask(w.db, agentOf(w.editor, 'laptop'), suggested, randomUUID(), collectionsAt);
  const document = await open(w, w.editor, homePath());
  const lines = document.querySelector('main ul[aria-label="Suggested tasks"]');
  expect(lines?.textContent).toContain('Follow up on the partner visit');
  const confirm = [...(lines?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent === 'Confirm',
  );
  expect(confirm).not.toBeUndefined();
}

describe.skipIf(!testServer)('tasks across the platform', () => {
  it('assigns a new task to the person who made it, or to the person an agent works for', () =>
    inWorld(assignedToTheCreator));
  it('lets a writer change every column of the all tasks table, area from a typeahead', () =>
    inWorld(everyColumnChanges));
  it('offers a quick add, assigned to you, in a task list you can write', () =>
    inWorld(quickAddInLists));
  it('lists a project page’s open tasks with a check each, and adds new ones to that project', () =>
    inWorld(tasksOnTheirProject));
  it('puts tasks suggested for you on Today with Confirm', () => inWorld(suggestedOnToday));
});
