import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { taskFileReplySchema, type Principal, type SetPropertyCommand } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { createApp } from '../app.tsx';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import type { FilesBucket } from '../env.ts';
import { createAccessFixture, fixtureAccessEnv } from '../testing/access-keys.ts';
import { collectionsAt, personWith, replyOf, requestOf, rowIn } from '../testing/collections.ts';
import { memoryBucket } from '../testing/files.ts';
import { postgresDeps, testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { collectionRowPath } from '../views/parts/paths.ts';

const PDF = Uint8Array.from([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 1, 2, 3]);
const fixture = createAccessFixture();
const clock = { now: () => collectionsAt };

type World = {
  readonly db: Database;
  readonly bucket: FilesBucket;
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
    title: 'Write the tunnel runbook',
  });
  return { db, bucket: memoryBucket(), editor, viewer, stranger, task };
}

function inWorld(work: (w: World) => Promise<void>): Promise<void> {
  return withAppDatabase(async (db) => work(await world(db)));
}

async function send(w: World, who: Principal, path: string, init: RequestInit = {}) {
  const keys = await fixture;
  const token = await keys.sign({ email: who.email ?? '' });
  return createApp(postgresDeps(w.db, keys)).request(
    path,
    { ...init, headers: { ...init.headers, 'cf-access-jwt-assertion': token } },
    { ...fixtureAccessEnv, FILES: w.bucket },
  );
}

function filePath(w: World, fileId: string): string {
  return `/api/collections/tasks/rows/${w.task}/files/${fileId}`;
}

function put(w: World, who: Principal, fileId: string, type = 'application/pdf') {
  return send(w, who, `${filePath(w, fileId)}?name=${encodeURIComponent('Runbook.pdf')}`, {
    method: 'PUT',
    headers: { 'content-type': type },
    body: PDF,
  });
}

async function reasonOf(response: Response): Promise<unknown> {
  return ((await response.json()) as Record<string, unknown>)['reason'];
}

async function open(w: World, who: Principal, path: string): Promise<Document> {
  const page = await getHtml(w.db, who.email ?? '', path, {}, clock);
  expect(page.status, path).toBe(200);
  expect(await screenProblems(page.text), path).toEqual([]);
  return new JSDOM(page.text).window.document;
}

async function storedListedAndServed(w: World) {
  const fileId = randomUUID();
  const stored = await put(w, w.editor, fileId);
  expect(stored.status).toBe(200);
  const reply = taskFileReplySchema.parse(await stored.json());
  expect(reply.file).toMatchObject({ taskId: w.task, name: 'Runbook.pdf', size: PDF.byteLength });
  const served = await send(w, w.viewer, reply.file.url);
  expect(served.status).toBe(200);
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(PDF);
  expect((await send(w, w.stranger, reply.file.url)).status).toBe(404);
  const page = await open(w, w.editor, collectionRowPath('tasks', w.task));
  const listed = page.querySelector('main ul[aria-label="Attachments"] a');
  expect(listed?.textContent).toBe('Runbook.pdf');
  expect(listed?.getAttribute('href')).toBe(reply.file.url);
  expect(page.querySelector(`main [data-task-file-remove="${fileId}"]`)).not.toBeNull();
  expect(page.querySelector('main input[type="file"][data-task-file-input]')).not.toBeNull();
  const rows = await replyOf(w.db, w.viewer, 'tasks');
  expect(rows.rows.find((row) => row.id === w.task)?.values['files']).toEqual([fileId]);
}

async function onlyWritersChange(w: World) {
  const fileId = randomUUID();
  const refused = await put(w, w.viewer, fileId);
  expect(refused.status).toBe(403);
  expect(await reasonOf(refused)).toBe('not_permitted');
  expect(await reasonOf(await put(w, w.stranger, fileId))).toBe('row_not_found');
  expect(await reasonOf(await put(w, w.editor, fileId, 'application/x-msdownload'))).toBe(
    'file_type_not_allowed',
  );
  expect((await put(w, w.editor, fileId)).status).toBe(200);
  const remove = { method: 'DELETE' };
  expect(await reasonOf(await send(w, w.viewer, filePath(w, fileId), remove))).toBe(
    'not_permitted',
  );
  const page = await open(w, w.viewer, collectionRowPath('tasks', w.task));
  expect(page.querySelector('main [data-task-file-remove]')).toBeNull();
  expect(page.querySelector('main input[data-task-file-input]')).toBeNull();
}

async function removedForGood(w: World) {
  const fileId = randomUUID();
  const stored = taskFileReplySchema.parse(await (await put(w, w.editor, fileId)).json());
  expect((await send(w, w.editor, filePath(w, fileId), { method: 'DELETE' })).status).toBe(200);
  expect((await send(w, w.editor, stored.file.url)).status).toBe(404);
  expect(await reasonOf(await send(w, w.editor, filePath(w, fileId), { method: 'DELETE' }))).toBe(
    'file_not_found',
  );
  const set: SetPropertyCommand = {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tasks',
    rowId: w.task,
    property: 'files',
    value: [randomUUID()],
  };
  expect(await setProperty(w.db, set, requestOf(w.editor))).toMatchObject({
    reason: 'property_not_writable',
  });
}

describe.skipIf(!testServer)('attachments on a task', () => {
  it('stores a writer’s file, lists it on the task and serves it to anyone who reads the task', () =>
    inWorld(storedListedAndServed));
  it('lets only a writer add or remove a file, of an allowed kind', () =>
    inWorld(onlyWritersChange));
  it('removes a file for good, and keeps the list written only by uploads', () =>
    inWorld(removedForGood));
});
