import { describe, expect, it } from 'vitest';
import { syncOnce } from '@uw/sync-client/engine';
import type { ReplicaStore } from '@uw/sync-client/store';
import { idOf } from '@uw/sync-client/testing/rows';
import {
  alice,
  aliceMeta,
  bob,
  commandsIn,
  shared,
  signedInAs,
} from '@uw/sync-client/testing/owner';
import type { DesktopStore } from '../store/owned-files.ts';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { useDiskStores } from '../store/testing/disk.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
import { fannedOut, folderFanout } from './fanout.ts';
import { mirrorFolder } from './mirror.ts';
import { unserialized } from './serial.ts';

const { port, file } = useDiskStores();

const now = new Date('2026-12-08T10:00:00.000Z');
const OFFLINE = 'ALICE OFFLINE TEXT';

type Copy = { folder: FakeFolder; path: string; open: () => Promise<DesktopStore> };

async function aliceFolderBeforeUpdate(): Promise<Copy> {
  const path = file();
  const before = await openSqliteStore(port(path), 'one');
  await before.putMeta({ ...aliceMeta, signedOut: true });
  await before.putRows('pages', [shared]);
  const folder = fakeFolder('/notes');
  await mirrorFolder(before, folder, new Set());
  const name = [...folder.files.keys()][0] ?? '';
  folder.files.set(name, (folder.files.get(name) ?? '').replace('Shared', OFFLINE));
  const open = async () =>
    fannedOut(
      await openSqliteStore(port(path), 'two'),
      folderFanout(folder, () => {}),
    );
  return { folder, path: name, open };
}

function launch(folder: FakeFolder, store: DesktopStore) {
  let ids = 200;
  return createFolder({
    folder,
    store,
    notes: [],
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => now,
  });
}

async function syncAs(store: ReplicaStore, person: typeof alice) {
  const { fetch, calls } = signedInAs(person);
  await syncOnce({ fetch, store, now: () => now, platform: 'desktop', label: 'D' });
  return commandsIn(calls).map((call) => call.body);
}

async function twoLaunchesAs(person: typeof alice) {
  const copy = await aliceFolderBeforeUpdate();
  const first = await copy.open();
  const ctl = launch(copy.folder, first);
  await ctl.start();
  const sentFirst = await syncAs(first, person);
  await ctl.mirror(true);
  const second = await copy.open();
  await launch(copy.folder, second).start();
  const sentSecond = await syncAs(second, person);
  return { copy, sent: [...sentFirst, ...sentSecond] };
}

describe('a markdown folder kept through a local schema change', () => {
  it('never sends the previous person’s unimported file edit as another person', async () => {
    const { copy, sent } = await twoLaunchesAs(bob);
    expect(JSON.stringify(sent)).not.toContain(OFFLINE);
    expect(copy.folder.files.get(copy.path) ?? '').not.toContain(OFFLINE);
  });

  it('still sends that edit for the same person signing back in', async () => {
    const { sent } = await twoLaunchesAs(alice);
    expect(JSON.stringify(sent)).toContain(OFFLINE);
  });
});
