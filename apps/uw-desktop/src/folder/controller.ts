import type { ReplicaStore } from '@uw/sync-client/store';
import type { Outcome } from '../hold-request.ts';
import type { FolderFacts } from '../screens/folder-section.tsx';
import { DESKTOP_ENDPOINT } from '../screens/paths.ts';
import type { EditDeps } from './edits.ts';
import { removeFiles } from './fanout.ts';
import { importFolder } from './import.ts';
import { mirrorFolder, type MirrorPort } from './mirror.ts';
import type { FolderBridge, FolderPort } from './port.ts';
import type { Serial } from './serial.ts';

type Action = (fields: ReadonlyMap<string, string>) => Promise<Outcome>;

export type FolderDeps = EditDeps & {
  readonly folder: FolderBridge;
  readonly store: ReplicaStore;
  readonly notes: string[];
  readonly serial: Serial;
  readonly hold: (work: () => Promise<void>) => Promise<void>;
};

export type FolderControl = {
  readonly start: () => Promise<void>;
  readonly poll: () => Promise<number>;
  readonly mirror: () => Promise<number>;
  readonly facts: () => Promise<FolderFacts>;
  readonly actions: () => ReadonlyMap<string, Action>;
};

const KEPT_NOTES = 5;
const STUCK = 'The markdown folder could not be updated. The app tries again after the next sync.';
const FORGOTTEN = 'The folder is no longer used. The files the app put there were deleted.';
const refusals: ReadonlyMap<string, string> = new Map([
  ['not_absolute', 'Type the full path of the folder, from the top of the disk.'],
  ['not_a_folder', 'There is no folder at that path.'],
  [
    'not_empty',
    'Choose an empty folder. The app deletes its files there when this copy is erased, so the folder must not hold other files.',
  ],
]);

export function remember(notes: string[], note: string): void {
  const said = notes.indexOf(note);
  if (said !== -1) notes.splice(said, 1);
  notes.unshift(note);
  notes.splice(KEPT_NOTES);
}

type State = {
  retry: string[];
  readonly kept: Set<string>;
  readonly written: Map<string, string>;
  readonly port: MirrorPort;
};

function recording(folder: FolderPort, written: Map<string, string>): MirrorPort {
  return {
    unchanged: (path, text) => written.set(path, text),
    list: () => folder.list(),
    read: (path) => folder.read(path),
    write: async (path, text) => {
      written.delete(path);
      await folder.write(path, text);
      written.set(path, text);
    },
    remove: async (path) => {
      written.delete(path);
      await folder.remove(path);
    },
  };
}

function skipped(state: State, waiting: readonly string[]): Set<string> {
  return new Set([...waiting, ...state.retry, ...state.kept]);
}

function guarded(deps: FolderDeps, work: () => Promise<void>): Promise<void> {
  const safe = async (): Promise<void> => {
    try {
      await work();
    } catch {
      remember(deps.notes, STUCK);
    }
  };
  return deps.hold(() => deps.serial(safe));
}

async function imported(deps: FolderDeps, state: State, paths: readonly string[]) {
  const all = [...new Set([...state.retry, ...paths])];
  if (all.length === 0) return 0;
  state.retry = all;
  const done = await importFolder(deps.store, state.port, all, deps, state.written);
  state.retry = done.retry;
  for (const path of all) state.kept.delete(path);
  for (const path of done.kept) state.kept.add(path);
  for (const note of done.notes) remember(deps.notes, note);
  return done.queued;
}

async function chosen(deps: FolderDeps): Promise<boolean> {
  return (await deps.folder.current().catch(() => null)) !== null;
}

async function choose(deps: FolderDeps, start: () => Promise<void>, path: string) {
  if (await chosen(deps)) return { text: 'Stop using the current folder first.' };
  let folder: string;
  try {
    folder = await deps.folder.choose(path.trim());
  } catch (reason) {
    return { text: refusals.get(String(reason)) ?? 'That folder could not be used.' };
  }
  await start();
  return { text: `Your pages are kept as markdown files in ${folder}.`, redraw: true };
}

async function forget(deps: FolderDeps): Promise<Outcome> {
  await deps.hold(() =>
    deps.serial(async () => {
      await removeFiles(
        deps.folder,
        () => true,
        (note) => remember(deps.notes, note),
      );
      await deps.folder.forget();
    }),
  );
  return { text: FORGOTTEN, redraw: true };
}

function freshState(folder: FolderPort): State {
  const written = new Map<string, string>();
  return { retry: [], kept: new Set(), written, port: recording(folder, written) };
}

async function started(deps: FolderDeps, state: State): Promise<void> {
  if (!(await chosen(deps))) return;
  state.retry = [];
  state.kept.clear();
  state.written.clear();
  await imported(deps, state, await deps.folder.list());
  await mirrorFolder(deps.store, state.port, skipped(state, []));
}

export function createFolder(deps: FolderDeps): FolderControl {
  const state = freshState(deps.folder);
  const start = () => guarded(deps, () => started(deps, state));
  const counted = async (work: () => Promise<number>): Promise<number> => {
    let queued = 0;
    await guarded(deps, async () => {
      queued = await work();
    });
    return queued;
  };
  const poll = () =>
    counted(async () => imported(deps, state, (await deps.folder.changes()).settled));
  const mirror = () =>
    counted(async () => {
      if (!(await chosen(deps))) return 0;
      const { settled, waiting } = await deps.folder.changes();
      const queued = await imported(deps, state, settled);
      await mirrorFolder(deps.store, state.port, skipped(state, waiting));
      return queued;
    });
  return {
    start,
    poll,
    mirror,
    facts: async () => ({
      path: await deps.folder.current().catch(() => null),
      notes: [...deps.notes],
    }),
    actions: () =>
      new Map<string, Action>([
        [
          `${DESKTOP_ENDPOINT}/choose_folder`,
          (fields) => choose(deps, start, fields.get('path') ?? ''),
        ],
        [`${DESKTOP_ENDPOINT}/forget_folder`, () => forget(deps)],
      ]),
  };
}
