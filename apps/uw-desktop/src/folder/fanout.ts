import type { JdArea, SyncTable } from '@uw/contracts';
import type { IndexedRow, ReplicaMeta, RowIndex, RowOf } from '@uw/sync-client/store';
import {
  tombstoneOf,
  type DesktopStore,
  type FolderLedger,
  type OwnedFile,
} from '../store/owned-files.ts';
import { inFolder } from './parked.ts';
import type { FolderBridge } from './port.ts';
import { unserialized, type Serial } from './serial.ts';

export type Fanout = {
  readonly erased: (ledger: FolderLedger) => Promise<void>;
  readonly purged: (ledger: FolderLedger, areas: readonly JdArea[]) => Promise<void>;
};

export const UNDELETED =
  'The files in your markdown folder could not all be deleted. Delete them by hand.';

type Which = (file: OwnedFile) => boolean;

async function removeEach(folder: FolderBridge, ledger: FolderLedger, files: OwnedFile[]) {
  const removed: string[] = [];
  const failed: OwnedFile[] = [];
  for (const file of files) {
    try {
      await folder.remove(file.path);
      removed.push(file.path);
    } catch {
      failed.push(file);
    }
  }
  await ledger.dropOwned(removed);
  for (const file of failed) await ledger.putOwned(tombstoneOf(file));
  return failed.length === 0;
}

async function keepForLater(folder: FolderBridge, ledger: FolderLedger, files: OwnedFile[]) {
  if ((await folder.saved()) === null) {
    await ledger.dropOwned(files.map((file) => file.path));
    return true;
  }
  for (const file of files) await ledger.putOwned(tombstoneOf(file));
  return false;
}

async function removeWhich(folder: FolderBridge, ledger: FolderLedger, which: Which) {
  const files = (await inFolder(ledger)).filter(which);
  if (files.length === 0) return true;
  if ((await folder.current()) === null) return keepForLater(folder, ledger, files);
  return removeEach(folder, ledger, files);
}

export async function removeFiles(
  folder: FolderBridge,
  ledger: FolderLedger,
  which: Which,
  note: (text: string) => void,
): Promise<void> {
  const whole = await removeWhich(folder, ledger, which).catch(() => false);
  if (!whole) note(UNDELETED);
}

export function folderFanout(
  folder: FolderBridge,
  note: (text: string) => void,
  serial: Serial = unserialized,
): Fanout {
  const removeWhere = (ledger: FolderLedger, which: Which) =>
    serial(() => removeFiles(folder, ledger, which, note));
  return {
    erased: (ledger) => removeWhere(ledger, () => true),
    purged: (ledger, areas) => {
      const purged = new Set<string>(areas);
      return removeWhere(ledger, (file) => purged.has(file.area));
    },
  };
}

export function fannedOut(store: DesktopStore, fanout: Fanout): DesktopStore {
  return {
    listOwned: () => store.listOwned(),
    putOwned: (file) => store.putOwned(file),
    dropOwned: (paths) => store.dropOwned(paths),
    getMeta: () => store.getMeta(),
    putMeta: (meta: ReplicaMeta) => store.putMeta(meta),
    putRows<T extends SyncTable>(table: T, rows: readonly RowOf<T>[]) {
      return store.putRows(table, rows);
    },
    deleteRows: (table, keys) => store.deleteRows(table, keys),
    getRow<T extends SyncTable>(table: T, key: string) {
      return store.getRow(table, key);
    },
    listRows<T extends SyncTable>(table: T) {
      return store.listRows(table);
    },
    listByIndex<I extends RowIndex>(index: I, value: string): Promise<IndexedRow<I>[]> {
      return store.listByIndex(index, value);
    },
    purgeAreas: async (areas) => {
      try {
        await store.purgeAreas(areas);
      } finally {
        await fanout.purged(store, areas);
      }
    },
    putOutbox: (entry) => store.putOutbox(entry),
    getOutbox: (id) => store.getOutbox(id),
    listOutbox: () => store.listOutbox(),
    deleteOutbox: (id) => store.deleteOutbox(id),
    getOwner: () => store.getOwner(),
    putOwner: (personId) => store.putOwner(personId),
    getRetention: () => store.getRetention(),
    erase: async () => {
      try {
        await store.erase();
      } finally {
        await fanout.erased(store);
      }
    },
    eraseRowsKeepOutbox: () => store.eraseRowsKeepOutbox(),
  };
}
