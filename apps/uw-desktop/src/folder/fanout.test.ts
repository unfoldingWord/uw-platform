import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder } from '../testing/fake-folder.ts';
import { fannedOut, folderFanout } from './fanout.ts';

const ours = (n: number) => `---\nuw_id: "${idOf(n)}"\nuw_version: 1\n---\nBody ${n}`;

function filled() {
  const folder = fakeFolder('/notes');
  folder.files.set('10-19/page-1.md', ours(1));
  folder.files.set('10-19/mine.md', '---\ntitle: Mine\n---\nMy own words');
  folder.files.set('20-29/page-2.md', ours(2));
  return folder;
}

async function storeOver(folder: ReturnType<typeof fakeFolder>, notes: string[] = []) {
  const inner = memoryDesktop();
  await inner.putMeta({ ...emptyMeta, held: ['10-19', '20-29'] });
  await inner.putRows('pages', [page(1), page(2, { jdArea: '20-29' })]);
  for (const [path, n, area] of [
    ['10-19/page-1.md', 1, '10-19'],
    ['20-29/page-2.md', 2, '20-29'],
  ] as const) {
    await inner.putOwned({ path, pageId: idOf(n), area, version: 1, text: ours(n), next: null });
  }
  return {
    inner,
    store: fannedOut(
      inner,
      folderFanout(folder, (note) => notes.push(note)),
    ),
  };
}

describe('erasing or purging the copy reaches the folder from one place', () => {
  it('deletes every page file when the copy is erased, and keeps files the app never saved', async () => {
    const folder = filled();
    const { inner, store } = await storeOver(folder);
    await store.erase();
    expect([...folder.files.keys()]).toEqual(['10-19/mine.md']);
    expect(await inner.getRow('pages', idOf(1))).toBeNull();
  });

  it('deletes the page files of a purged area and keeps the rest', async () => {
    const folder = filled();
    const { store } = await storeOver(folder);
    await store.purgeAreas(['10-19']);
    expect([...folder.files.keys()].sort()).toEqual(['10-19/mine.md', '20-29/page-2.md']);
  });

  it('keeps the files through a resync, which pulls the same pages again', async () => {
    const folder = filled();
    const { store } = await storeOver(folder);
    await store.eraseRowsKeepOutbox();
    expect(folder.files.size).toBe(3);
  });

  it('does nothing with no folder chosen', async () => {
    const folder = fakeFolder(null);
    const notes: string[] = [];
    const { inner, store } = await storeOver(folder, notes);
    await store.erase();
    expect(await inner.getMeta()).toBeNull();
    expect(notes).toEqual([]);
  });

  it('still erases the copy when the folder cannot be changed, and says so', async () => {
    const folder = filled();
    folder.broken = true;
    const notes: string[] = [];
    const { inner, store } = await storeOver(folder, notes);
    await store.erase();
    expect(await inner.getRow('pages', idOf(1))).toBeNull();
    expect(notes).toEqual([
      'The files in your markdown folder could not all be deleted. Delete them by hand.',
    ]);
  });
});

describe('erasing the copy when the store fails', () => {
  it('still deletes the page files when erasing the copy fails', async () => {
    const folder = filled();
    const { inner } = await storeOver(folder);
    const quiet = { erased: async () => undefined, purged: async () => undefined };
    const failing = { ...fannedOut(inner, quiet), erase: () => Promise.reject(new Error('disk')) };
    const store = fannedOut(
      failing,
      folderFanout(folder, () => undefined),
    );
    await expect(store.erase()).rejects.toThrow('disk');
    expect([...folder.files.keys()]).toEqual(['10-19/mine.md']);
  });
});
