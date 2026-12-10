import type { LocalClock } from '@uw/core/dates';
import { syncOnce, type SyncReport } from '@uw/sync-client/engine';
import type { SyncStatus } from '@uw/sync-client/status';
import type { OfflineConfig } from '@uw/offline-ui/offline-config';
import { matchScreen } from '@uw/offline-ui/screens/registry';
import { statusNow } from '@uw/offline-ui/status-core';
import { createSyncLoop, type LoopState, type SyncLoop } from '@uw/offline-ui/sync-loop';
import type { Bridge } from './bridge.ts';
import { watchDirty, type DirtyWatch } from './dirty.ts';
import { wireForms } from './forms.ts';
import { createWork, type Host, type Work } from './host.ts';
import { liveView } from './live-status.ts';
import { bridgeFetch } from './platform-fetch.ts';
import { createRouter, wireLinks, type Router } from './router.ts';
import { createFolder, remember, type FolderControl } from './folder/controller.ts';
import { fannedOut, folderFanout } from './folder/fanout.ts';
import { createSerial } from './folder/serial.ts';
import { drawDesktop } from './screens/draw.tsx';
import type { DesktopFacts } from './screens/settings.tsx';
import { desktopScreens, SIGNING_IN_PATH } from './screens/paths.ts';
import { sealCopy, type Sealed } from './seal.ts';
import { desktopActions, untilSignIn, type SessionMemory } from './session.ts';
import { paintStatus } from './status.ts';
import type { DesktopStore } from './store/owned-files.ts';
import { wireSurface } from './surface.ts';
import { applyTheme, markTheme, wireTheme } from './theme.ts';

const SYNC_EVERY_MS = 300_000;
const DUE_CHECK_MS = 5_000;
const SEAL_EVERY_MS = 60_000;
const FOLDER_EVERY_MS = 1_000;
const unsentStates: ReadonlySet<string> = new Set(['waiting', 'sending']);
const retryAfter: ReadonlyMap<string, number> = new Map([
  ['offline', 30_000],
  ['signed_out', 10_000],
]);

export type DesktopDeps = {
  readonly window: Host;
  readonly bridge: Bridge;
  readonly store: DesktopStore;
  readonly config: OfflineConfig;
  readonly now: () => Date;
  readonly uuid: () => string;
  readonly every: (ms: number, run: () => void) => void;
  readonly timeZone?: string;
};

export type Desktop = { readonly router: Router; readonly settled: () => Promise<void> };

type Parts = {
  readonly deps: DesktopDeps;
  readonly work: Work;
  readonly fetch: typeof fetch;
  readonly sealed: { erased: boolean };
  readonly memory: SessionMemory;
  readonly sync: {
    startedAt: number | null;
    triedAt: number;
    published: string | null;
    outcome: string | null;
    stale: boolean;
  };
  readonly reach: { back: boolean };
  readonly moves: { at: string | null; asked: number };
  loop: SyncLoop;
  router: Router;
  folder: FolderControl;
  dirty: DirtyWatch;
};

function quietly(work: Promise<void>): Promise<void> {
  return work.catch(() => undefined);
}

function clockOf(deps: DesktopDeps): LocalClock {
  const now = deps.now();
  return deps.timeZone === undefined ? { now } : { now, timeZone: deps.timeZone };
}

async function statusOf(parts: Parts): Promise<SyncStatus> {
  const { store, now } = parts.deps;
  const status = await statusNow(store, parts.loop.state(), now());
  const meta = await store.getMeta();
  const fresh = (meta?.replicaId ?? null) === null && meta?.revoked !== true;
  return parts.sealed.erased && fresh ? { kind: 'erased' } : status;
}

async function publishLive(parts: Parts, status: SyncStatus): Promise<void> {
  const outbox = await parts.deps.store.listOutbox();
  const unsent = outbox.filter((entry) => unsentStates.has(entry.state)).length;
  const view = liveView({ status, unsent, triedAt: parts.sync.triedAt });
  const key = JSON.stringify(view);
  if (key === parts.sync.published) return;
  parts.sync.published = key;
  await quietly(parts.deps.bridge.surface.publish(view));
}

async function repaint(parts: Parts): Promise<void> {
  const status = await statusOf(parts);
  const back = parts.reach.back && parts.dirty.dirty();
  await paintStatus(parts.deps.window.document, status, clockOf(parts.deps), back);
  await publishLive(parts, status);
}

function editing(parts: Parts): boolean {
  const path = parts.router.url().pathname;
  if (desktopScreens.has(path) || matchScreen(path).screen.shape === 'Form') return true;
  const active = parts.deps.window.document.activeElement;
  return active?.closest('form') !== null && active?.closest('form') !== undefined;
}

function runSoon(parts: Parts, queued: number): void {
  if (queued > 0) void parts.work.track(parts.loop.run());
}

function settledReport(parts: Parts, state: LoopState): void {
  if (state.syncing || state.report === null) return;
  parts.sync.triedAt = parts.deps.now().getTime();
  if (state.report.outcome === 'offline') parts.reach.back = false;
  void parts.work.track(quietly(parts.deps.bridge.surface.report(state.report.outcome)));
}

function copyChanged(parts: Parts, report: SyncReport): boolean {
  const { sync } = parts;
  const changed =
    sync.stale || report.erased || report.outcome === 'synced' || report.outcome !== sync.outcome;
  sync.stale = false;
  sync.outcome = report.outcome;
  return changed;
}

function redrawAfter(parts: Parts, state: LoopState): boolean {
  if (state.syncing || state.report === null || editing(parts)) return false;
  return copyChanged(parts, state.report);
}

async function published(parts: Parts, state: LoopState): Promise<void> {
  settledReport(parts, state);
  if (!state.syncing) runSoon(parts, await parts.folder.mirror(state.report?.outcome === 'synced'));
  if (redrawAfter(parts, state)) await parts.router.redraw();
  else await repaint(parts);
}

async function factsOf(parts: Parts): Promise<DesktopFacts> {
  const { bridge, store } = parts.deps;
  const origin = await bridge.platformOrigin().catch(() => '');
  const folder = await parts.folder.facts();
  const owned = folder.path === null ? [] : await store.listOwned();
  const files = owned.filter((file) => file.text !== null).length;
  return { origin, folder, files, signInFailed: parts.memory.signInFailed };
}

function reportMove(parts: Parts, url: URL): void {
  const path = `${url.pathname}${url.search}`;
  const moved = parts.moves.at !== null && parts.moves.at !== path;
  parts.moves.at = path;
  if (moved && parts.moves.asked === 0) {
    void parts.work.track(quietly(parts.deps.bridge.surface.drawn(path)));
  }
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
        facts: () => factsOf(parts),
      });
    },
    drawn: async (url) => {
      markTheme(deps.window);
      parts.dirty.check();
      reportMove(parts, url);
      await repaint(parts);
    },
  });
}

async function loopOf(parts: Parts): Promise<SyncLoop> {
  const { deps } = parts;
  const label = `Desktop on ${await deps.bridge.deviceName().catch(() => 'this computer')}`;
  const sync = async () => {
    const quiet = await untilSignIn(deps.store, parts.memory, deps.now());
    if (quiet !== null) return quiet;
    parts.sync.startedAt = deps.now().getTime();
    const sealed = await sealNow(parts);
    if (sealed.erased || sealed.purged.length > 0) parts.sync.stale = true;
    return syncOnce({
      fetch: parts.fetch,
      store: deps.store,
      now: deps.now,
      platform: 'desktop',
      label,
    });
  };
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

function syncDue(parts: Parts): boolean {
  const { startedAt, triedAt } = parts.sync;
  const state = parts.loop.state();
  if (state.syncing) return false;
  if (startedAt === null) return true;
  const now = parts.deps.now().getTime();
  const retry = retryAfter.get(state.report?.outcome ?? 'offline');
  if (retry !== undefined) return now - triedAt + DUE_CHECK_MS > retry;
  return now - startedAt >= SYNC_EVERY_MS;
}

function syncAtOnce(parts: Parts): void {
  void parts.work.track(parts.loop.run());
}

function syncIfDue(parts: Parts): void {
  if (syncDue(parts)) syncAtOnce(parts);
}

async function tick(parts: Parts): Promise<void> {
  await sealTick(parts);
  runSoon(parts, await parts.folder.poll());
  syncIfDue(parts);
}

function leaving(parts: Parts) {
  return (from: URL, to: URL): void => {
    const fromScreen = desktopScreens.has(from.pathname);
    const toPlatform = !desktopScreens.has(to.pathname) && !to.pathname.startsWith('/offline/');
    if (!fromScreen || !toPlatform) return;
    const path = `${to.pathname}${to.search}`;
    void parts.work.track(quietly(parts.deps.bridge.surface.showLive(path)));
  };
}

function wireFormsOf(parts: Parts): void {
  const { deps, work } = parts;
  wireForms({
    ...deps,
    work,
    actions: new Map([
      ...desktopActions({ ...deps, ...parts, loop: parts.loop, here: () => parts.router.url() }),
      ...parts.folder.actions(),
    ]),
    saved: async (go) => {
      syncAtOnce(parts);
      if (go !== null) await parts.router.go(go);
    },
    redraw: () => parts.router.redraw(),
    repaint: () => repaint(parts),
    go: async (href) => {
      await parts.router.go(href);
    },
    hold: (held) => parts.loop.hold(held),
  });
}

function wireAll(parts: Parts): void {
  const { deps, work } = parts;
  wireLinks(deps.window, parts.router, work, leaving(parts));
  wireTheme(deps.window);
  wireFormsOf(parts);
  deps.window.addEventListener(
    'online',
    () => void work.track(quietly(deps.bridge.surface.probeNow())),
  );
  deps.every(DUE_CHECK_MS, () => syncIfDue(parts));
  deps.every(SEAL_EVERY_MS, () => void work.track(sealTick(parts)));
  deps.every(
    FOLDER_EVERY_MS,
    () => void work.track(parts.folder.poll().then((n) => runSoon(parts, n))),
  );
}

async function signInFailed(parts: Parts): Promise<void> {
  parts.memory.signInFailed = true;
  if (parts.router.url().pathname === SIGNING_IN_PATH) await parts.router.redraw();
}

function listen(parts: Parts): Promise<void> {
  return wireSurface({
    bridge: parts.deps.bridge.surface,
    work: parts.work,
    draw: async (path) => {
      parts.reach.back = false;
      parts.moves.asked += 1;
      try {
        return await parts.router.go(path);
      } finally {
        parts.moves.asked -= 1;
      }
    },
    reachable: () => {
      parts.reach.back = true;
    },
    sync: () => syncAtOnce(parts),
    tick: () => tick(parts),
    signInFailed: () => signInFailed(parts),
  });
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

function dirtyOf(parts: Parts): DirtyWatch {
  const report = (dirty: boolean): void => {
    void parts.work.track(quietly(parts.deps.bridge.surface.dirty(dirty)));
    if (parts.reach.back) void parts.work.track(repaint(parts));
  };
  return watchDirty(parts.deps.window.document, report);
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
    memory: { quietUntil: 0, signInFailed: false },
    sync: {
      startedAt: null,
      triedAt: deps.now().getTime(),
      published: null,
      outcome: null,
      stale: false,
    },
    reach: { back: false },
    moves: { at: null, asked: 0 },
  } as unknown as Parts;
  parts.loop = await loopOf(parts);
  parts.folder = folderOf(parts, notes, serial);
  parts.router = routerOf(parts);
  parts.dirty = dirtyOf(parts);
  wireAll(parts);
  await parts.folder.start();
  await parts.router.redraw();
  await quietly(listen(parts));
  syncAtOnce(parts);
  return { router: parts.router, settled: parts.work.settled };
}
