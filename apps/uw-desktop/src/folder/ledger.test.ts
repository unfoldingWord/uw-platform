import { describe, expect, it } from 'vitest';
import { updatePageCommandSchema } from '@uw/contracts';
import { replay } from '@uw/sync-client/outbox';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { ownerCursor } from '@uw/sync-client/testing/owner';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { useDiskStores } from '../store/testing/disk.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
import { importFolder } from './import.ts';
import { parseFile } from './markdown.ts';
import { unserialized } from './serial.ts';

const PATH = '10-19/page-1.md';
const now = new Date('2026-12-08T10:00:00.000Z');
const pulled: ReplicaMeta = {
  ...emptyMeta,
  cursor: ownerCursor,
  held: ['10-19'],
  lastSyncedAt: '2026-12-08T09:59:00.000Z',
};
const { port, file } = useDiskStores();

type Store = Awaited<ReturnType<typeof openSqliteStore>>;

function deps() {
  let ids = 100;
  return { uuid: () => idOf(++ids), now: () => now };
}

function launch(folder: FakeFolder, store: Store, notes: string[] = []) {
  return createFolder({
    folder,
    store,
    notes,
    serial: unserialized,
    hold: (work) => work(),
    ...deps(),
  });
}

async function exported(store: Store): Promise<FakeFolder> {
  await store.putMeta(pulled);
  await store.putRows('pages', [page(1)]);
  const folder = fakeFolder('/notes');
  await launch(folder, store).start();
  return folder;
}

function edit(folder: FakeFolder, from: string, to: string): void {
  folder.files.set(PATH, (folder.files.get(PATH) ?? '').replace(from, to));
}

function shown(folder: FakeFolder) {
  return parseFile(folder.files.get(PATH) ?? '');
}

describe('a folder edit keeps the version the file was written at as its base', () => {
  it('sends a v1-based edit as v1 even when a pull installed v2 first, and holds the conflict', async () => {
    const store = await openSqliteStore(port());
    const folder = await exported(store);
    edit(folder, 'Body 1', 'Local body');
    await store.putRows('pages', [page(1, { version: 2, bodyMd: 'Remote body' })]);
    expect((await importFolder(store, folder, [PATH], deps())).queued).toBe(1);
    const [queued] = await store.listOutbox();
    expect(updatePageCommandSchema.parse(queued?.body).expectedVersion).toBe(1);
    const sent: unknown[] = [];
    const fetch = async (_input: unknown, init?: RequestInit) => {
      sent.push(init?.body);
      return Response.json({ status: 'accepted', requestId: idOf(1) });
    };
    await replay({
      fetch: fetch as typeof globalThis.fetch,
      store,
      refresh: async () => undefined,
    });
    expect(sent).toEqual([]);
    expect(await store.listOutbox()).toMatchObject([
      { state: 'held', held: { reason: 'conflict' } },
    ]);
  });

  it('does not send an unchanged v1 file as a rollback after a restart between pull and mirror', async () => {
    const path = file();
    const first = await openSqliteStore(port(path));
    const folder = await exported(first);
    await first.putRows('pages', [page(1, { version: 2, bodyMd: 'Remote body' })]);
    const again = await openSqliteStore(port(path));
    const ctl = launch(folder, again);
    await ctl.start();
    expect(await again.listOutbox()).toEqual([]);
    await ctl.mirror(true);
    expect(shown(folder)).toMatchObject({ uwVersion: 2, bodyMd: 'Remote body' });
  });

  it('keeps a changed file the app has no record of writing, and sends nothing', async () => {
    const store = await openSqliteStore(port());
    await store.putMeta(pulled);
    await store.putRows('pages', [page(1, { version: 2, bodyMd: 'Remote body' })]);
    const folder = fakeFolder('/notes');
    const text = `---\nuw_id: "${idOf(1)}"\nuw_version: 1\ntitle: "Page 1"\n---\nLocal body`;
    folder.files.set(PATH, text);
    const done = await importFolder(store, folder, [PATH], deps());
    expect(done.kept).toEqual([PATH]);
    expect(await store.listOutbox()).toEqual([]);
    expect(folder.files.get(PATH)).toBe(text);
  });
});

describe('the files the app wrote are found by their record, not their contents', () => {
  it('deletes an exported file whose uw_id was damaged, and keeps a file it never wrote', async () => {
    const { fannedOut, folderFanout } = await import('./fanout.ts');
    const inner = await openSqliteStore(port());
    const folder = await exported(inner);
    edit(folder, `uw_id: "${idOf(1)}"`, 'uw_id: broken');
    folder.files.set('10-19/mine.md', `---\nuw_id: "${idOf(9)}"\n---\nMy notes`);
    const notes: string[] = [];
    await fannedOut(
      inner,
      folderFanout(folder, (note) => notes.push(note)),
    ).erase();
    expect([...folder.files.keys()]).toEqual(['10-19/mine.md']);
    expect(notes).toEqual([]);
  });

  it('says so when an exported file could not be deleted', async () => {
    const { fannedOut, folderFanout } = await import('./fanout.ts');
    const inner = await openSqliteStore(port());
    const folder = await exported(inner);
    edit(folder, '---\nuw_id', '--\nuw_id');
    const removing = folder.remove;
    Object.assign(folder, {
      remove: async (path: string) =>
        path === PATH ? Promise.reject(new Error('busy')) : removing(path),
    });
    const notes: string[] = [];
    await fannedOut(
      inner,
      folderFanout(folder, (note) => notes.push(note)),
    ).erase();
    expect(notes).toEqual([
      'The files in your markdown folder could not all be deleted. Delete them by hand.',
    ]);
  });
});

describe('files the folder keeps back are looked at again after each sync', () => {
  it('brings an exported v1 file to v2 when a rebuilt copy pulls the page again', async () => {
    const path = file();
    const folder = await exported(await openSqliteStore(port(path), 'one'));
    const rebuilt = await openSqliteStore(port(path), 'two');
    const ctl = launch(folder, rebuilt);
    await ctl.start();
    await rebuilt.putMeta(pulled);
    await rebuilt.putRows('pages', [page(1, { version: 2, bodyMd: 'Remote body' })]);
    await ctl.mirror(true);
    expect(shown(folder)).toMatchObject({ uwVersion: 2, bodyMd: 'Remote body' });
  });

  it('removes the file of a page that left the copy even after its edit could not be saved', async () => {
    const store = await openSqliteStore(port());
    const folder = await exported(store);
    const notes: string[] = [];
    const ctl = launch(folder, store, notes);
    edit(folder, '"Page 1"', '"  "');
    folder.settled.add(PATH);
    await ctl.poll();
    expect(folder.files.has(PATH)).toBe(true);
    await store.deleteRows('pages', [idOf(1)]);
    await ctl.mirror(true);
    expect(folder.files.has(PATH)).toBe(false);
    expect(notes[0]).toBe(
      `${PATH} had a change that was not sent, but its page is no longer kept on this computer, so the file was removed.`,
    );
  });
});

describe('the record of files the app wrote', () => {
  it('leaves a file alone while a rebuilt copy has not finished its first sync', async () => {
    const path = file();
    const folder = await exported(await openSqliteStore(port(path), 'one'));
    const before = folder.files.get(PATH);
    const ctl = launch(folder, await openSqliteStore(port(path), 'two'));
    await ctl.start();
    await ctl.mirror(false);
    expect(folder.files.get(PATH)).toBe(before);
  });

  it('keeps the paths but not the text of the files when the copy is erased', async () => {
    const store = await openSqliteStore(port());
    await exported(store);
    await store.erase();
    expect(await store.listOwned()).toEqual([
      { path: PATH, pageId: idOf(1), area: '10-19', version: null, text: null, next: null },
    ]);
  });
});
