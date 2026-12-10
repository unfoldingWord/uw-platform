import { describe, expect, it } from 'vitest';
import { updatePageCommandSchema } from '@uw/contracts';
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

async function editedThenRebuilt() {
  const path = file();
  const first = await openSqliteStore(port(path), 'one');
  await first.putMeta(pulled);
  await first.putRows('pages', [page(1)]);
  const folder = fakeFolder('/notes');
  await launch(folder, first).start();
  folder.files.set(PATH, (folder.files.get(PATH) ?? '').replace('Body 1', 'Unsent words'));
  const rebuilt = await openSqliteStore(port(path), 'two');
  return { folder, rebuilt };
}

describe('a sync that stopped before the server had sent everything', () => {
  it('deletes no kept file of a page it has not pulled yet, and sends it once a later sync does', async () => {
    const { folder, rebuilt } = await editedThenRebuilt();
    const notes: string[] = [];
    const ctl = launch(folder, rebuilt, notes);
    await ctl.start();
    await rebuilt.putMeta({ ...pulled, partial: true });
    await rebuilt.putRows('pages', [page(2)]);
    await ctl.mirror(true);
    expect(parseFile(folder.files.get(PATH) ?? '')?.bodyMd).toBe('Unsent words');
    expect(notes).toEqual([]);
    await rebuilt.putMeta({ ...pulled, partial: false });
    await rebuilt.putRows('pages', [page(1)]);
    await ctl.mirror(true);
    const sent = (await rebuilt.listOutbox()).map(
      (entry) => updatePageCommandSchema.parse(entry.body).bodyMd,
    );
    expect(sent).toEqual(['Unsent words']);
  });
});
