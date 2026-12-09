import { memoryStore } from '@uw/sync-client/memory-store';
import type { ReplicaStore } from '@uw/sync-client/store';
import type { DesktopStore, FolderLedger, OwnedFile } from '../store/owned-files.ts';

export function memoryLedger(): FolderLedger {
  const files = new Map<string, OwnedFile>();
  return {
    listOwned: async () =>
      [...files.values()].sort((a, b) => a.path.localeCompare(b.path)).map((file) => ({ ...file })),
    putOwned: async (file) => {
      files.set(file.path, { ...file });
    },
    dropOwned: async (paths) => {
      for (const path of paths) files.delete(path);
    },
  };
}

export function memoryDesktop(store: ReplicaStore = memoryStore()): DesktopStore {
  return Object.assign(Object.create(store) as ReplicaStore, memoryLedger());
}
