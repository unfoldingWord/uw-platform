import { describe, expect, it } from 'vitest';
import { updatePageCommandSchema } from '@uw/contracts';
import { discardEntry, replay } from '@uw/sync-client/outbox';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { ownerCursor } from '@uw/sync-client/testing/owner';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { useDiskStores } from '../store/testing/disk.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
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

const refused: typeof globalThis.fetch = () => Promise.reject(new Error('offline'));

type Store = Awaited<ReturnType<typeof openSqliteStore>>;

function launch(folder: FakeFolder, store: Store, notes: string[] = []) {
  let ids = 100;
  return createFolder({
    folder,
    store,
    notes,
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => now,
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

async function pullV2(store: Store): Promise<void> {
  await store.putMeta(pulled);
  await store.putRows('pages', [page(1, { version: 2, bodyMd: 'Remote body' })]);
}

async function sentEdits(store: Store) {
  return (await store.listOutbox()).map((entry) => {
    const body = updatePageCommandSchema.parse(entry.body);
    return [entry.state, body.expectedVersion, body.bodyMd];
  });
}

async function rebuiltWith(change: (folder: FakeFolder) => void) {
  const path = file();
  const folder = await exported(await openSqliteStore(port(path), 'one'));
  const rebuilt = await openSqliteStore(port(path), 'two');
  return { folder, rebuilt, change: () => change(folder) };
}

describe('an edit of a page a rebuilt copy has not pulled yet', () => {
  it('is sent with its v1 base once the first sync brings the page back', async () => {
    const { folder, rebuilt, change } = await rebuiltWith((each) =>
      edit(each, 'Body 1', 'Local body'),
    );
    change();
    const ctl = launch(folder, rebuilt);
    await ctl.start();
    await pullV2(rebuilt);
    await ctl.mirror(true);
    expect(await sentEdits(rebuilt)).toEqual([['waiting', 1, 'Local body']]);
    expect(parseFile(folder.files.get(PATH) ?? '')).toMatchObject({ bodyMd: 'Local body' });
    await replay({ fetch: refused, store: rebuilt, refresh: async () => undefined });
    expect(await sentEdits(rebuilt)).toEqual([['held', 1, 'Local body']]);
  });

  it('is sent when it was saved before the first sync finished', async () => {
    const { folder, rebuilt } = await rebuiltWith(() => undefined);
    const ctl = launch(folder, rebuilt);
    await ctl.start();
    edit(folder, 'Body 1', 'Saved early');
    folder.settled.add(PATH);
    await ctl.poll();
    await pullV2(rebuilt);
    await ctl.mirror(true);
    expect(await sentEdits(rebuilt)).toEqual([['waiting', 1, 'Saved early']]);
  });
});

describe('a file kept back while an earlier edit waits for review', () => {
  it('says the later text goes to review on its own once that review is done', async () => {
    const store = await openSqliteStore(port());
    const folder = await exported(store);
    const notes: string[] = [];
    const ctl = launch(folder, store, notes);
    folder.edit(PATH, (folder.files.get(PATH) ?? '').replace('Body 1', 'Mine A'));
    await ctl.poll();
    await pullV2(store);
    await replay({ fetch: refused, store, refresh: async () => undefined });
    folder.edit(PATH, (folder.files.get(PATH) ?? '').replace('Mine A', 'Mine B'));
    await ctl.poll();
    expect(notes[0]).toBe(
      `${PATH} has a change waiting for your review under Reconnect, so this edit was not sent yet. Your text stays in the file, and it goes to review too once that change is settled.`,
    );
    const [held] = await store.listOutbox();
    await discardEntry(store, held?.id ?? '');
    await ctl.mirror(true);
    await replay({ fetch: refused, store, refresh: async () => undefined });
    expect(await sentEdits(store)).toEqual([
      ['discarded', 1, 'Mine A'],
      ['held', 1, 'Mine B'],
    ]);
  });
});
