import { describe, expect, it } from 'vitest';
import { statusNow } from '@uw/offline-ui/status-core';
import { contractMeta } from '@uw/sync-client/testing/store-contract';
import { idOf } from '@uw/sync-client/testing/rows';
import { fannedOut, folderFanout } from '../folder/fanout.ts';
import { sealCopy } from '../seal.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { openSqliteStore } from './sqlite-store.ts';
import { useDiskStores } from './testing/disk.ts';

const { port, file } = useDiskStores();

const exported = `---\nuw_id: "${idOf(1)}"\nuw_version: 1\n---\nPage text`;
const lastSync = { ...contractMeta, lastSyncedAt: '2026-10-01T09:00:00.000Z', maxOfflineDays: 30 };
const idle = { syncing: false, report: null };

async function exportedBy(olderBuild: boolean) {
  const path = file();
  const sql = port(path);
  const before = await openSqliteStore(sql, 'one');
  await before.putMeta(lastSync);
  await before.putOwned({
    path: '10-19/page-1.md',
    pageId: idOf(1),
    area: '10-19',
    version: 1,
    text: exported,
    next: null,
  });
  if (olderBuild)
    await sql.batch([{ sql: "DELETE FROM meta WHERE key = 'retention'", params: [] }]);
  const folder = fakeFolder('/notes');
  folder.files.set('10-19/page-1.md', exported);
  return { path, folder };
}

async function reopened(path: string, version: string, folder: FakeFolder) {
  const inner = await openSqliteStore(port(path), version);
  const store = fannedOut(
    inner,
    folderFanout(folder, () => undefined),
  );
  return { folder, inner, store };
}

async function exportedThenUpgraded(olderBuild = true) {
  const { path, folder } = await exportedBy(olderBuild);
  return reopened(path, 'two', folder);
}

async function upgradedTwice() {
  const { path, folder } = await exportedBy(true);
  await openSqliteStore(port(path), 'two');
  return reopened(path, 'three', folder);
}

describe('the retention deadline survives an app update', () => {
  it('erases an exported page past its deadline after the local schema changed', async () => {
    const { folder, inner, store } = await exportedThenUpgraded();
    const sealed = await sealCopy(store, new Date('2026-12-09T09:00:00.000Z'));
    expect(sealed.erased).toBe(true);
    expect(folder.files.has('10-19/page-1.md')).toBe(false);
    expect((await inner.listOwned()).map((owned) => owned.text)).not.toContain(exported);
  });

  it('erases past the deadline it kept itself when the schema changes again', async () => {
    const { folder, store } = await exportedThenUpgraded(false);
    expect((await sealCopy(store, new Date('2026-12-09T09:00:00.000Z'))).erased).toBe(true);
    expect(folder.files.size).toBe(0);
  });

  it('erases past a deadline that only its retention record holds after a second update', async () => {
    const { folder, inner, store } = await upgradedTwice();
    expect(await inner.getMeta()).toBeNull();
    expect((await sealCopy(store, new Date('2026-12-09T09:00:00.000Z'))).erased).toBe(true);
    expect(folder.files.size).toBe(0);
    expect(await inner.listOwned()).toEqual([]);
  });

  it('warns in the status line before it erases what an update kept', async () => {
    const { store } = await upgradedTwice();
    expect(await statusNow(store, idle, new Date('2026-10-28T09:00:00.000Z'))).toEqual({
      kind: 'erase_soon',
      daysLeft: 3,
    });
  });

  it('erases nothing after the update while the deadline has not passed', async () => {
    const { folder, inner, store } = await exportedThenUpgraded();
    const sealed = await sealCopy(store, new Date('2026-10-20T09:00:00.000Z'));
    expect(sealed.erased).toBe(false);
    expect(folder.files.get('10-19/page-1.md')).toBe(exported);
    expect((await inner.listOwned()).map((owned) => owned.text)).toEqual([exported]);
  });
});
