import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { tasks } from '@uw/db/schema';
import { agentOf } from '../testing/kernel.ts';
import { collectionsAt, personWith } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { suggestTask, type SuggestedTask } from './suggest.ts';

const AREA = '80-89';
const write = () => ({ traceId: randomUUID(), at: collectionsAt });

function taskOf(assignees: readonly string[], change: Partial<SuggestedTask> = {}): SuggestedTask {
  return {
    taskId: randomUUID(),
    jdArea: AREA,
    title: 'Book the venue',
    pageId: null,
    due: '2026-12-01',
    assignees: [...assignees],
    source: 'chat',
    description: '',
    ...change,
  };
}

function idOf(actor: Principal): string {
  if (actor.personId === null) throw new Error('a test person has an id');
  return actor.personId;
}

async function provesSuggestedWithOwner(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const task = taskOf([idOf(ed)]);
  expect(await suggestTask(db, agentOf(ed, 'laptop'), task, write())).toEqual({
    ok: true,
    taskId: task.taskId,
    status: 'suggested',
  });
  const [row] = await db.select().from(tasks).where(eq(tasks.id, task.taskId));
  expect(row).toMatchObject({
    status: 'suggested',
    assignees: [idOf(ed)],
    due: '2026-12-01',
    source: 'chat',
  });
}

async function provesReaderRefused(db: Database) {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: AREA }]);
  expect(await suggestTask(db, reader, taskOf([]), write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
}

async function provesUnknownOwnerRefused(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  expect(await suggestTask(db, ed, taskOf([randomUUID()]), write())).toEqual({
    ok: false,
    reason: 'person_not_found',
  });
  expect(await suggestTask(db, ed, taskOf([], { pageId: randomUUID() }), write())).toEqual({
    ok: false,
    reason: 'page_not_found',
  });
  expect(await suggestTask(db, ed, taskOf([], { due: '2026-13-40' }), write())).toEqual({
    ok: false,
    reason: 'invalid_value',
  });
}

describe.skipIf(!testServer)('D1 suggestTask files a suggested task for an area editor', () => {
  it('writes a suggested task with its owner, due date and source', () =>
    withAppDatabase(provesSuggestedWithOwner));
  it('refuses a reader of the area', () => withAppDatabase(provesReaderRefused));
  it('refuses an owner who is not a person, a page out of reach and a bad date', () =>
    withAppDatabase(provesUnknownOwnerRefused));
});
