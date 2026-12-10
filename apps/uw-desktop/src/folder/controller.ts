import type { Outcome } from '../hold-request.ts';
import { systemOf, type FolderFacts } from '../screens/folder-section.tsx';
import { DESKTOP_ENDPOINT } from '../screens/paths.ts';
import type { EditDeps } from './edits.ts';
import { removeFiles, UNDELETED } from './fanout.ts';
import { importFolder } from './import.ts';
import { isTombstone } from './ledger.ts';
import type { DesktopStore } from '../store/owned-files.ts';
import { mirrorFolder } from './mirror.ts';
import { inFolder, LEFT_AWAY, park, unpark } from './parked.ts';
import type { FolderBridge } from './port.ts';
import type { Serial } from './serial.ts';

type Action = (fields: ReadonlyMap<string, string>) => Promise<Outcome>;

export type FolderDeps = EditDeps & {
  readonly folder: FolderBridge;
  readonly store: DesktopStore;
  readonly notes: string[];
  readonly serial: Serial;
  readonly hold: (work: () => Promise<void>) => Promise<void>;
};

export type FolderControl = {
  readonly start: () => Promise<void>;
  readonly poll: () => Promise<number>;
  readonly mirror: (complete: boolean) => Promise<number>;
  readonly facts: () => Promise<FolderFacts>;
  readonly actions: () => ReadonlyMap<string, Action>;
};

const KEPT_NOTES = 5;
const STUCK = 'The markdown folder could not be updated. The app tries again after the next sync.';
const FORGOTTEN = 'The folder is no longer used. The files the app put there were deleted.';
const refusals: ReadonlyMap<string, string> = new Map([
  ['not_absolute', 'Type the full path of the folder, from the top of the disk.'],
  ['not_a_folder', 'There is no folder at that path.'],
  ['cancelled', 'No folder was chosen.'],
  ['in_use', 'Stop using the current folder first.'],
  [
    'not_sync_host',
    'This window cannot choose the folder. Open Settings in the app and try again.',
  ],
  ['not_allowed', 'The app cannot use a folder with that name. Choose another folder.'],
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

type State = { retry: string[]; readonly kept: Set<string>; readonly unpulled: Set<string> };

function skipped(state: State, waiting: readonly string[]): Set<string> {
  return new Set([...waiting, ...state.retry]);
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
  const done = await importFolder(deps.store, deps.folder, all, deps);
  state.retry = done.retry;
  for (const path of all) {
    state.kept.delete(path);
    state.unpulled.delete(path);
  }
  for (const path of done.kept) state.kept.add(path);
  for (const path of done.unpulled) state.unpulled.add(path);
  for (const note of done.notes) remember(deps.notes, note);
  return done.queued;
}

async function chosen(deps: FolderDeps): Promise<boolean> {
  return (await deps.folder.current().catch(() => null)) !== null;
}

async function leaveBehind(deps: FolderDeps, before: string | null): Promise<void> {
  if (before !== null) {
    if (await park(deps.store, before)) remember(deps.notes, LEFT_AWAY);
    return;
  }
  const owned = await inFolder(deps.store);
  await deps.store.dropOwned(owned.map((file) => file.path));
  if (owned.some(isTombstone)) remember(deps.notes, UNDELETED);
}

async function adopt(
  deps: FolderDeps,
  start: () => Promise<void>,
  attempt: () => Promise<string>,
): Promise<Outcome> {
  if (await chosen(deps)) return { text: 'Stop using the current folder first.' };
  const before = await deps.folder.saved().catch(() => null);
  let folder: string;
  try {
    folder = await attempt();
  } catch (reason) {
    return { text: refusals.get(String(reason)) ?? 'That folder could not be used.' };
  }
  if (folder !== before) {
    await leaveBehind(deps, before);
    await unpark(deps.store, folder);
  }
  await start();
  return { text: `Your pages are kept as markdown files in ${folder}.`, redraw: true };
}

async function forget(deps: FolderDeps): Promise<Outcome> {
  await deps.hold(() =>
    deps.serial(async () => {
      await removeFiles(
        deps.folder,
        deps.store,
        () => true,
        (note) => remember(deps.notes, note),
      );
      await deps.folder.forget();
      await deps.store.dropOwned((await inFolder(deps.store)).map((file) => file.path));
    }),
  );
  return { text: FORGOTTEN, redraw: true };
}

async function mirrored(
  deps: FolderDeps,
  state: State,
  waiting: readonly string[],
  complete: boolean,
) {
  const busy = skipped(state, waiting);
  const notes = await mirrorFolder(deps.store, deps.folder, busy, complete, state.kept);
  for (const note of notes) remember(deps.notes, note);
}

async function pulledWhole(deps: FolderDeps): Promise<boolean> {
  return (await deps.store.getMeta())?.partial !== true;
}

async function started(deps: FolderDeps, state: State): Promise<void> {
  if (!(await chosen(deps))) return;
  state.retry = [];
  state.kept.clear();
  state.unpulled.clear();
  await imported(deps, state, await deps.folder.list());
  await mirrored(deps, state, [], false);
}

export function createFolder(deps: FolderDeps): FolderControl {
  const state: State = { retry: [], kept: new Set(), unpulled: new Set() };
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
  const mirror = (complete: boolean) =>
    counted(async () => {
      if (!(await chosen(deps))) return 0;
      const { settled, waiting } = await deps.folder.changes();
      const queued = await imported(deps, state, [...state.kept, ...state.unpulled, ...settled]);
      await mirrored(deps, state, waiting, complete && (await pulledWhole(deps)));
      return queued;
    });
  return {
    start,
    poll,
    mirror,
    facts: async () => ({
      path: await deps.folder.current().catch(() => null),
      notes: [...deps.notes],
      system: systemOf(globalThis.navigator?.userAgent ?? ''),
    }),
    actions: () =>
      new Map<string, Action>([
        [
          `${DESKTOP_ENDPOINT}/choose_folder`,
          (fields) =>
            adopt(deps, start, () => deps.folder.choose((fields.get('path') ?? '').trim())),
        ],
        [`${DESKTOP_ENDPOINT}/pick_folder`, () => adopt(deps, start, () => deps.folder.pick())],
        [`${DESKTOP_ENDPOINT}/forget_folder`, () => forget(deps)],
      ]),
  };
}
