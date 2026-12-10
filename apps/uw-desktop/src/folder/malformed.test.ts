import { describe, expect, it } from 'vitest';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { ownerCursor } from '@uw/sync-client/testing/owner';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { useDiskStores } from '../store/testing/disk.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
import { unserialized } from './serial.ts';

const PATH = '10-19/page-1.md';
const now = new Date('2026-12-08T10:00:00.000Z');
const pulled: ReplicaMeta = {
  ...emptyMeta,
  cursor: ownerCursor,
  held: ['10-19'],
  lastSyncedAt: '2026-12-08T09:59:00.000Z',
};
const { port } = useDiskStores();

async function unterminated(notes: string[]) {
  const store = await openSqliteStore(port());
  await store.putMeta(pulled);
  await store.putRows('pages', [page(1)]);
  const folder: FakeFolder = fakeFolder('/notes');
  let ids = 100;
  const ctl = createFolder({
    folder,
    store,
    notes,
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => now,
  });
  await ctl.start();
  const text = folder.files.get(PATH) ?? '';
  const closing = text.indexOf('\n---\n');
  folder.edit(PATH, text.slice(0, closing) + text.slice(closing + '\n---'.length));
  await ctl.poll();
  await store.deleteRows('pages', [idOf(1)]);
  return { folder, ctl };
}

describe('a page file whose frontmatter no longer closes', () => {
  it('is deleted once a finished sync confirms its page left the copy', async () => {
    const notes: string[] = [];
    const { folder, ctl } = await unterminated(notes);
    expect(notes[0]).toBe(
      `${PATH} was not sent. Its frontmatter could not be read. Your text stays in the file, and the app leaves the file alone until you change it.`,
    );
    await ctl.mirror(true);
    expect(folder.files.has(PATH)).toBe(false);
    expect(notes[0]).toBe(
      `${PATH} had a change that was not sent, but its page is no longer kept on this computer, so the file was removed.`,
    );
  });

  it('stays while the first sync of the copy has not finished', async () => {
    const { folder, ctl } = await unterminated([]);
    await ctl.mirror(false);
    expect(folder.files.has(PATH)).toBe(true);
  });
});
