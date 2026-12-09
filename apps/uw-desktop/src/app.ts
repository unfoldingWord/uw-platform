import { syncOnce } from '@uw/sync-client/engine';
import type { SyncStatus } from '@uw/sync-client/status';
import type { OfflineConfig } from '@uw/offline-ui/offline-config';
import { matchScreen } from '@uw/offline-ui/screens/registry';
import { statusNow } from '@uw/offline-ui/status-core';
import { createSyncLoop, type LoopState, type SyncLoop } from '@uw/offline-ui/sync-loop';
import type { Bridge, SignInState } from './bridge.ts';
import { wireForms } from './forms.ts';
import { createWork, type Host, type Work } from './host.ts';
import { bridgeFetch } from './platform-fetch.ts';
import { createRouter, wireLinks, type Router } from './router.ts';
import { createFolder, remember, type FolderControl } from './folder/controller.ts';
import { fannedOut, folderFanout } from './folder/fanout.ts';
import { createSerial } from './folder/serial.ts';
import { drawDesktop } from './screens/draw.tsx';
import type { DesktopFacts } from './screens/settings.tsx';
import { SETTINGS_PATH } from './screens/paths.ts';
import { sealCopy, type Sealed } from './seal.ts';
import { desktopActions, untilSignIn } from './session.ts';
import { paintStatus } from './status.ts';
import type { DesktopStore } from './store/owned-files.ts';
import { applyTheme, markTheme, wireTheme } from './theme.ts';

const SYNC_EVERY_MS = 300_000;
const SEAL_EVERY_MS = 60_000;
const FOLDER_EVERY_MS = 1_000;

export type DesktopDeps = {
  readonly window: Host;
  readonly bridge: Bridge;
  readonly store: DesktopStore;
  readonly config: OfflineConfig;
  readonly now: () => Date;
  readonly uuid: () => string;
  readonly every: (ms: number, run: () => void) => void;
};

export type Desktop = { readonly router: Router; readonly settled: () => Promise<void> };

type Parts = {
  readonly deps: DesktopDeps;
  readonly work: Work;
  readonly fetch: typeof fetch;
  readonly sealed: { erased: boolean };
  loop: SyncLoop;
  router: Router;
  folder: FolderControl;
};

async function statusOf(parts: Parts): Promise<SyncStatus> {
  const { store, now } = parts.deps;
  const status = await statusNow(store, parts.loop.state(), now());
  const meta = await store.getMeta();
  const fresh = (meta?.replicaId ?? null) === null && meta?.revoked !== true;
  return parts.sealed.erased && fresh ? { kind: 'erased' } : status;
}

async function repaint(parts: Parts): Promise<void> {
  await paintStatus(parts.deps.window.document, await statusOf(parts));
}

function editing(parts: Parts): boolean {
  const path = parts.router.url().pathname;
  if (path === SETTINGS_PATH || matchScreen(path).screen.shape === 'Form') return true;
  const active = parts.deps.window.document.activeElement;
  return active?.closest('form') !== null && active?.closest('form') !== undefined;
}

function runSoon(parts: Parts, queued: number): void {
  if (queued > 0) void parts.work.track(parts.loop.run());
}

async function published(parts: Parts, state: LoopState): Promise<void> {
  if (!state.syncing) runSoon(parts, await parts.folder.mirror(state.report?.outcome === 'synced'));
  if (!state.syncing && state.report !== null && !editing(parts)) await parts.router.redraw();
  else await repaint(parts);
}

async function factsOf(bridge: Bridge, folder: FolderControl): Promise<DesktopFacts> {
  const signIn = await bridge.signInState().catch((): SignInState => 'signed_out');
  const origin = await bridge.platformOrigin().catch(() => '');
  return { signIn, origin, folder: await folder.facts() };
}

function routerOf(parts: Parts): Router {
  const { deps } = parts;
  return createRouter({
    window: deps.window,
    work: parts.work,
    draw: async (url) => {
      await sealNow(parts);
      return drawDesktop(url, {
        store: deps.store,
        now: deps.now(),
        config: deps.config,
        facts: () => factsOf(deps.bridge, parts.folder),
      });
    },
    drawn: async () => {
      markTheme(deps.window);
      await repaint(parts);
    },
  });
}

async function loopOf(parts: Parts): Promise<SyncLoop> {
  const { deps } = parts;
  const label = `Desktop on ${await deps.bridge.deviceName().catch(() => 'this computer')}`;
  const sync = async () =>
    (await untilSignIn(deps.store)) ??
    syncOnce({ fetch: parts.fetch, store: deps.store, now: deps.now, platform: 'desktop', label });
  return createSyncLoop({
    sync,
    publish: (state) => published(parts, state),
    now: () => deps.now().getTime(),
  });
}

async function sealNow(parts: Parts): Promise<Sealed> {
  const sealed = await sealCopy(parts.deps.store, parts.deps.now());
  if (sealed.erased) parts.sealed.erased = true;
  return sealed;
}

async function sealTick(parts: Parts): Promise<void> {
  const sealed = await sealNow(parts);
  if (sealed.erased || sealed.purged.length > 0) await parts.router.redraw();
  else await repaint(parts);
}

function wireAll(parts: Parts): void {
  const { deps, work } = parts;
  const run = (): void => void work.track(parts.loop.run());
  wireLinks(deps.window, parts.router, work);
  wireTheme(deps.window);
  wireForms({
    ...deps,
    work,
    actions: new Map([
      ...desktopActions({ ...deps, ...parts, loop: parts.loop }),
      ...parts.folder.actions(),
    ]),
    saved: async (go) => {
      run();
      if (go !== null) await parts.router.go(go);
    },
    redraw: () => parts.router.redraw(),
    repaint: () => repaint(parts),
    go: (href) => parts.router.go(href),
  });
  deps.window.addEventListener('online', run);
  deps.every(SYNC_EVERY_MS, run);
  deps.every(SEAL_EVERY_MS, () => void work.track(sealTick(parts)));
  deps.every(
    FOLDER_EVERY_MS,
    () => void work.track(parts.folder.poll().then((n) => runSoon(parts, n))),
  );
}

function folderOf(parts: Parts, notes: string[], serial: ReturnType<typeof createSerial>) {
  const { deps } = parts;
  return createFolder({
    folder: deps.bridge.folder,
    store: deps.store,
    notes,
    serial,
    hold: (work) => parts.loop.hold(work),
    uuid: deps.uuid,
    now: deps.now,
  });
}

export async function startDesktop(given: DesktopDeps): Promise<Desktop> {
  applyTheme(given.window);
  const notes: string[] = [];
  const serial = createSerial();
  const fanout = folderFanout(given.bridge.folder, (note) => remember(notes, note), serial);
  const deps = { ...given, store: fannedOut(given.store, fanout) };
  const sealed = await sealCopy(deps.store, deps.now());
  const parts = {
    deps,
    work: createWork(),
    fetch: bridgeFetch(deps.bridge),
    sealed: { erased: sealed.erased },
  } as Parts;
  parts.loop = await loopOf(parts);
  parts.folder = folderOf(parts, notes, serial);
  parts.router = routerOf(parts);
  wireAll(parts);
  await parts.folder.start();
  await parts.router.redraw();
  void parts.work.track(parts.loop.run());
  return { router: parts.router, settled: parts.work.settled };
}
