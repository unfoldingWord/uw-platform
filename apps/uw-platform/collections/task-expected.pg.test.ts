import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setPropertyCommandSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { memoryStore } from '@uw/sync-client/memory-store';
import { replay } from '@uw/sync-client/outbox';
import { task } from '@uw/sync-client/testing/rows';
import {
  accepted,
  collectionsAt,
  personWith,
  replyOf,
  requestOf,
  rowIn,
} from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { ensureBuiltIns } from './builtins/seed.ts';
import { setProperty } from './rows.ts';

type Rig = { readonly ana: Principal; readonly ben: Principal; readonly rowId: string };

function withRig(work: (db: Database, rig: Rig) => Promise<void>) {
  return withAppDatabase(async (db) => {
    await ensureBuiltIns(db, collectionsAt);
    const ana = await personWith(db, 'ana', [
      { role: 'viewer', area: '00-09' },
      { role: 'editor', area: '30-39' },
    ]);
    const ben = await personWith(db, 'ben', [
      { role: 'viewer', area: '00-09' },
      { role: 'editor', area: '30-39' },
    ]);
    const rowId = await rowIn(db, ana, {
      collection: 'tasks',
      jdArea: '30-39',
      title: 'Translate Mark',
      values: { priority: 'normal' },
    });
    await work(db, { ana, ben, rowId });
  });
}

function set(rowId: string, value: string, expectedValue?: string) {
  const expected = expectedValue === undefined ? {} : { expectedValue };
  return {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tasks',
    rowId,
    property: 'priority',
    value,
    ...expected,
  } as const;
}

async function priorityOf(db: Database, actor: Principal, rowId: string): Promise<unknown> {
  const read = await replyOf(db, actor, 'tasks');
  return read.rows.find((row) => row.id === rowId)?.values['priority'];
}

async function provesStaleRefused(db: Database, { ana, ben, rowId }: Rig) {
  accepted(await setProperty(db, set(rowId, 'high'), requestOf(ben)));
  const replayed = await setProperty(db, set(rowId, 'low', 'normal'), requestOf(ana));
  expect(replayed).toMatchObject({ status: 'error', reason: 'stale_version' });
  expect(await priorityOf(db, ana, rowId)).toBe('high');
}

async function provesMatchingAndOnline(db: Database, { ana, rowId }: Rig) {
  accepted(await setProperty(db, set(rowId, 'high', 'normal'), requestOf(ana)));
  accepted(await setProperty(db, set(rowId, 'high', 'normal'), requestOf(ana)));
  accepted(await setProperty(db, set(rowId, 'low'), requestOf(ana)));
  expect(await priorityOf(db, ana, rowId)).toBe('low');
  const onPages = { ...set(rowId, 'x', 'y'), collection: 'project' };
  expect(await setProperty(db, onPages, requestOf(ana))).toMatchObject({
    reason: 'malformed_command',
  });
}

function serverFetch(db: Database, actor: Principal): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const command = setPropertyCommandSchema.parse(JSON.parse(String(init?.body)));
    const outcome = await setProperty(db, command, requestOf(actor));
    return Response.json(outcome, { status: outcome.status === 'accepted' ? 200 : 409 });
  }) as typeof fetch;
}

async function provesReplayHeld(db: Database, { ana, ben, rowId }: Rig) {
  const store = memoryStore();
  await store.putRows('tasks', [task(1, { id: rowId, jdArea: '30-39', priority: 'normal' })]);
  const id = randomUUID();
  await store.putOutbox({
    id,
    endpoint: '/api/collections/commands',
    command: 'set_property',
    body: { ...set(rowId, 'low'), requestId: id },
    base: { kind: 'task_property', taskId: rowId, property: 'priority', value: 'normal' },
    recordedAt: collectionsAt.toISOString(),
    state: 'waiting',
    held: null,
  });
  accepted(await setProperty(db, set(rowId, 'high'), requestOf(ben)));
  const refresh = async () => {
    const priority = String(await priorityOf(db, ana, rowId));
    await store.putRows('tasks', [
      task(1, { id: rowId, jdArea: '30-39', priority: priority as 'high' }),
    ]);
  };
  const report = await replay({ fetch: serverFetch(db, ana), store, refresh });
  expect(report).toMatchObject({ sent: 0, held: 1 });
  expect((await store.getOutbox(id))?.held).toEqual({
    reason: 'conflict',
    theirs: { value: 'high' },
  });
  expect(await priorityOf(db, ana, rowId)).toBe('high');
}

describe.skipIf(!testServer)(
  'OF a replayed task edit is checked against what its person saw',
  () => {
    it('refuses a value whose expected base another edit already changed, and keeps that edit', () =>
      withRig(provesStaleRefused));

    it('writes when the expected base still holds or is already the value, and without one online', () =>
      withRig(provesMatchingAndOnline));

    it('holds the offline edit for review when the server moved, and the server keeps its value', () =>
      withRig(provesReplayHeld));
  },
);
