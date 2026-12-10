import type { FolderBridge, FolderChanges } from '../folder/port.ts';

export type FakeFolder = FolderBridge & {
  readonly files: Map<string, string>;
  readonly writes: string[];
  readonly settled: Set<string>;
  readonly waiting: Set<string>;
  readonly unreadable: Set<string>;
  chosen: string | null;
  pickable: string | null;
  refusal: string | null;
  away: boolean;
  broken: boolean;
  readonly edit: (path: string, text: string | null) => void;
};

function guard(folder: FakeFolder): void {
  if (folder.broken) throw 'write_failed';
  if (folder.chosen === null || folder.away) throw 'no_folder';
}

function drained(folder: FakeFolder): FolderChanges {
  const changes = { settled: [...folder.settled].sort(), waiting: [...folder.waiting].sort() };
  folder.settled.clear();
  return changes;
}

function chosenAt(folder: FakeFolder, path: string): string {
  if (folder.refusal !== null) throw folder.refusal;
  if (!path.startsWith('/')) throw 'not_absolute';
  folder.chosen = path;
  folder.away = false;
  return path;
}

export function fakeFolder(chosen: string | null = null): FakeFolder {
  const folder: FakeFolder = {
    files: new Map(),
    writes: [],
    settled: new Set(),
    waiting: new Set(),
    unreadable: new Set(),
    chosen,
    pickable: null,
    refusal: null,
    away: false,
    broken: false,
    edit: (path, text) => {
      if (text === null) folder.files.delete(path);
      else folder.files.set(path, text);
      folder.settled.add(path);
    },
    list: async () => {
      guard(folder);
      return [...folder.files.keys()].sort();
    },
    read: async (path) => {
      guard(folder);
      if (folder.unreadable.has(path)) throw 'unreadable';
      return folder.files.get(path) ?? null;
    },
    write: async (path, text) => {
      guard(folder);
      folder.writes.push(path);
      folder.files.set(path, text);
    },
    remove: async (path) => {
      guard(folder);
      folder.files.delete(path);
    },
    current: async () => (folder.away ? null : folder.chosen),
    saved: async () => folder.chosen,
    choose: async (path) => chosenAt(folder, path),
    pick: async () => {
      if (folder.pickable === null) throw 'cancelled';
      return chosenAt(folder, folder.pickable);
    },
    forget: async () => {
      folder.chosen = null;
    },
    changes: async () =>
      folder.chosen === null || folder.away ? { settled: [], waiting: [] } : drained(folder),
  };
  return folder;
}
