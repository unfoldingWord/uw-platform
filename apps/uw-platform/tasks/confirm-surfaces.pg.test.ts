import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { viewSettingsSchema, type Principal, type SetPropertyCommand } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { tasks } from '@uw/db/schema';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import { checkItem, commentTask } from '../collections/task-commands.ts';
import { moveCard, saveView } from '../collections/view-commands.ts';
import { agentOf } from '../testing/kernel.ts';
import { accepted, collectionsAt, personWith, requestOf } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { getHtml } from '../testing/views.ts';
import { collectionRowPath, homePath } from '../views/parts/paths.ts';
import { descriptionRevision } from './check-item.ts';
import { suggestTask } from './suggest.ts';
import { createTask } from './store.ts';

const AREA = '80-89';
const OTHER_AREA = '70-79';
const clock = { now: () => collectionsAt };
const checklist = 'Send the notes.\n\n- [ ] Draft them\n- [ ] Share them';

type Rig = { readonly db: Database; readonly ana: Principal; readonly ben: Principal };

function idOf(actor: Principal): string {
  if (actor.personId === null) throw new Error('a test person has an id');
  return actor.personId;
}

function withRig(work: (rig: Rig) => Promise<void>) {
  return withAppDatabase(async (db) => {
    await ensureBuiltIns(db, collectionsAt);
    const grants = [
      { role: 'editor', area: AREA },
      { role: 'editor', area: OTHER_AREA },
      { role: 'viewer', area: '00-09' },
    ] as const;
    const ana = await personWith(db, 'ana', grants);
    const ben = await personWith(db, 'ben', grants);
    await work({ db, ana, ben });
  });
}

async function suggestedFor(rig: Rig, assignee: Principal, description = ''): Promise<string> {
  const taskId = randomUUID();
  const task = { taskId, jdArea: AREA, title: 'Send the notes', pageId: null, due: null };
  const made = await suggestTask(
    rig.db,
    rig.ana,
    { ...task, assignees: [idOf(assignee)], source: '', description },
    { traceId: randomUUID(), at: collectionsAt },
  );
  expect(made).toMatchObject({ ok: true });
  return taskId;
}

async function statusOf(db: Database, taskId: string): Promise<string | undefined> {
  const [row] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  return row?.status;
}

function cell(taskId: string, property: string, value: SetPropertyCommand['value']) {
  return {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tasks',
    rowId: taskId,
    property,
    value,
  } as const;
}

async function open(rig: Rig, who: Principal, path: string): Promise<Document> {
  const page = await getHtml(rig.db, who.email ?? '', path, {}, clock);
  expect(page.status, path).toBe(200);
  return new JSDOM(page.text).window.document;
}

function formPosting(document: Document, taskId: string, label: string): SetPropertyCommand {
  const forms = [...document.querySelectorAll('main form[data-command="set_property"]')];
  const form = forms.find(
    (candidate) =>
      candidate.querySelector(`input[name="rowId"][value="${taskId}"]`) !== null &&
      [...candidate.querySelectorAll('button')].some(
        (button) => button.textContent === label || button.getAttribute('aria-label') === label,
      ),
  );
  expect(form, label).not.toBeUndefined();
  const field = (name: string) =>
    form?.querySelector(`input[name="${name}"]`)?.getAttribute('value') ?? '';
  return {
    ...cell(field('rowId'), field('property'), field('value')),
    collection: field('collection'),
  };
}

async function todayButtonsGoThroughConfirm(rig: Rig) {
  const taskId = randomUUID();
  const task = { taskId, jdArea: AREA, title: 'Follow up on the visit', pageId: null, due: null };
  const agent = agentOf(rig.ana, 'laptop');
  expect(await createTask(rig.db, agent, task, randomUUID(), collectionsAt)).toMatchObject({
    ok: true,
  });
  const today = await open(rig, rig.ana, homePath());
  for (const label of ['Confirm', 'Dismiss']) {
    const posted = formPosting(today, taskId, label);
    const asBen = await setProperty(
      rig.db,
      { ...posted, requestId: randomUUID() },
      requestOf(rig.ben),
    );
    expect(asBen).toMatchObject({ reason: 'not_task_confirmer' });
    const asAgent = await setProperty(
      rig.db,
      { ...posted, requestId: randomUUID() },
      requestOf(agent),
    );
    expect(asAgent).toMatchObject({ reason: 'not_permitted' });
  }
  expect(await statusOf(rig.db, taskId)).toBe('suggested');
  accepted(await setProperty(rig.db, formPosting(today, taskId, 'Confirm'), requestOf(rig.ana)));
  expect(await statusOf(rig.db, taskId)).toBe('open');
}

async function taskPageButtonsGoThroughConfirm(rig: Rig) {
  const taskId = await suggestedFor(rig, rig.ana);
  const page = await open(rig, rig.ben, collectionRowPath('tasks', taskId));
  for (const label of ['Confirm', 'Dismiss']) {
    const posted = formPosting(page, taskId, label);
    expect(await setProperty(rig.db, posted, requestOf(rig.ben))).toMatchObject({
      reason: 'not_task_confirmer',
    });
  }
  expect(
    await setProperty(rig.db, cell(taskId, 'status', 'done'), requestOf(rig.ben)),
  ).toMatchObject({ reason: 'not_task_confirmer' });
  expect(await statusOf(rig.db, taskId)).toBe('suggested');
}

async function boardDragGoesThroughConfirm(rig: Rig) {
  const taskId = await suggestedFor(rig, rig.ana);
  const viewId = randomUUID();
  const settings = viewSettingsSchema.parse({
    name: 'By status',
    layout: 'board',
    scope: 'personal',
    group: { property: 'status', by: 'value' },
  });
  const view = {
    command: 'save_view',
    requestId: randomUUID(),
    collection: 'tasks',
    viewId,
  } as const;
  accepted(await saveView(rig.db, { ...view, settings }, requestOf(rig.ben)));
  const drag = (group: string) =>
    ({
      command: 'move_card',
      requestId: randomUUID(),
      viewId,
      rowId: taskId,
      group,
      after: null,
      before: null,
    }) as const;
  for (const group of ['open', 'dismissed', 'done']) {
    expect(await moveCard(rig.db, drag(group), requestOf(rig.ben))).toMatchObject({
      reason: 'not_task_confirmer',
    });
  }
  expect(await statusOf(rig.db, taskId)).toBe('suggested');
}

async function checklistAndCommentsLeaveItSuggested(rig: Rig) {
  const taskId = await suggestedFor(rig, rig.ana, checklist);
  const revision = await descriptionRevision(checklist);
  const tick = { command: 'check_task_item', requestId: randomUUID(), taskId, item: 0 } as const;
  accepted(await checkItem(rig.db, { ...tick, checked: true, revision }, requestOf(rig.ben)));
  const said = { command: 'comment_task', requestId: randomUUID(), taskId } as const;
  const comment = { ...said, commentId: randomUUID(), bodyMd: 'Drafted.' };
  accepted(await commentTask(rig.db, comment, requestOf(rig.ben)));
  expect(await statusOf(rig.db, taskId)).toBe('suggested');
  expect(
    await setProperty(rig.db, cell(taskId, 'status', 'open'), requestOf(rig.ben)),
  ).toMatchObject({ reason: 'not_task_confirmer' });
}

async function areaMoveLeavesItSuggested(rig: Rig) {
  const taskId = await suggestedFor(rig, rig.ana);
  accepted(await setProperty(rig.db, cell(taskId, 'area', OTHER_AREA), requestOf(rig.ben)));
  expect(await statusOf(rig.db, taskId)).toBe('suggested');
  expect(
    await setProperty(rig.db, cell(taskId, 'status', 'open'), requestOf(rig.ben)),
  ).toMatchObject({ reason: 'not_task_confirmer' });
  accepted(await setProperty(rig.db, cell(taskId, 'status', 'open'), requestOf(rig.ana)));
}

describe.skipIf(!testServer)('ADR 0060 holds on every surface that changes a task', () => {
  it('Confirm and Dismiss on Today refuse anyone but the person an agent suggested it for', () =>
    withRig(todayButtonsGoThroughConfirm));
  it('Confirm, Dismiss and the completion check on the task page refuse a stranger', () =>
    withRig(taskPageButtonsGoThroughConfirm));
  it('dragging a suggested card on a status board refuses a stranger', () =>
    withRig(boardDragGoesThroughConfirm));
  it('ticking a checklist item or commenting leaves a suggested task suggested', () =>
    withRig(checklistAndCommentsLeaveItSuggested));
  it('moving a suggested task to another area does not confirm it', () =>
    withRig(areaMoveLeavesItSuggested));
});
