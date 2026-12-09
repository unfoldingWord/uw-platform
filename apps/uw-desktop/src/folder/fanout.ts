import type { JdArea, SyncTable } from '@uw/contracts';
import type { IndexedRow, ReplicaMeta, ReplicaStore, RowIndex, RowOf } from '@uw/sync-client/store';
import { parseFile } from './markdown.ts';
import type { FolderBridge } from './port.ts';
import { unserialized, type Serial } from './serial.ts';
import { areaOfPath } from './view.ts';

export type Fanout = {
  readonly erased: () => Promise<void>;
  readonly purged: (areas: readonly JdArea[]) => Promise<void>;
};

const UNDELETED =
  'The files in your markdown folder could not all be deleted. Delete them by hand.';

async function removeIfOurs(folder: FolderBridge, path: string): Promise<boolean> {
  let text: string | null;
  try {
    text = await folder.read(path);
  } catch {
    return false;
  }
  if (text !== null && (parseFile(text)?.uwId ?? null) !== null) await folder.remove(path);
  return true;
}

export async function removeFiles(
  folder: FolderBridge,
  gone: (path: string) => boolean,
  note: (text: string) => void,
): Promise<void> {
  if ((await folder.current().catch(() => null)) === null) return;
  let whole = true;
  try {
    for (const path of await folder.list()) {
      if (gone(path) && !(await removeIfOurs(folder, path))) whole = false;
    }
  } catch {
    whole = false;
  }
  if (!whole) note(UNDELETED);
}

export function folderFanout(
  folder: FolderBridge,
  note: (text: string) => void,
  serial: Serial = unserialized,
): Fanout {
  const removeWhere = (gone: (path: string) => boolean) =>
    serial(() => removeFiles(folder, gone, note));
  return {
    erased: () => removeWhere(() => true),
    purged: (areas) => {
      const purged = new Set<string>(areas);
      return removeWhere((path) => purged.has(areaOfPath(path)));
    },
  };
}

export function fannedOut(store: ReplicaStore, fanout: Fanout): ReplicaStore {
  return {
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
        await fanout.purged(areas);
      }
    },
    putOutbox: (entry) => store.putOutbox(entry),
    getOutbox: (id) => store.getOutbox(id),
    listOutbox: () => store.listOutbox(),
    deleteOutbox: (id) => store.deleteOutbox(id),
    erase: async () => {
      try {
        await store.erase();
      } finally {
        await fanout.erased();
      }
    },
    eraseRowsKeepOutbox: () => store.eraseRowsKeepOutbox(),
  };
}
