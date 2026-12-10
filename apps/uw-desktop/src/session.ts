import type { SyncReport } from '@uw/sync-client/engine';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import type { SyncLoop } from '@uw/offline-ui/sync-loop';
import type { Bridge } from './bridge.ts';
import { requestHold, type Outcome } from './hold-request.ts';
import {
  DESKTOP_ENDPOINT,
  HOLD_ENDPOINT,
  LIVE_SIGN_IN_PATH,
  desktopScreens,
} from './screens/paths.ts';

export type Action = (fields: ReadonlyMap<string, string>) => Promise<Outcome>;

export type SessionMemory = { quietUntil: number; signInFailed: boolean };

export type SessionDeps = {
  readonly bridge: Bridge;
  readonly store: ReplicaStore;
  readonly loop: SyncLoop;
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
  readonly now: () => Date;
  readonly memory: SessionMemory;
  readonly here: () => URL;
};

const SIGN_OUT_QUIET_MS = 60_000;

const SIGNED_OUT = 'Signed out. This copy was erased from this computer.';
const NOT_SIGNED_OUT =
  'This copy was erased, but the app could not sign you out of the platform. Sign out on the platform page.';
const SIGN_IN = 'Sign in on the page that opens. This copy syncs once you are signed in.';
const NO_SIGN_IN = 'The sign-in page could not be opened. Try again.';
const OFFLINE = 'This needs a connection. Try again when you are back online.';
const syncWords: ReadonlyMap<SyncReport['outcome'], string> = new Map([
  ['synced', 'Synced.'],
  ['offline', OFFLINE],
  ['signed_out', 'Sign in again to sync this copy.'],
]);

async function confirmOwner(store: ReplicaStore): Promise<void> {
  const meta = await store.getMeta();
  if (meta === null) return;
  await store.putMeta({
    ...meta,
    signedOut: false,
    checkOwner: meta.checkOwner || meta.replicaId !== null,
  });
}

export async function untilSignIn(
  store: ReplicaStore,
  memory: SessionMemory,
  now: Date,
): Promise<SyncReport | null> {
  if (now.getTime() >= memory.quietUntil) return null;
  const meta = await store.getMeta();
  return {
    outcome: 'signed_out',
    reason: null,
    rounds: 0,
    erased: false,
    sent: 0,
    held: 0,
    waiting: 0,
    syncedAt: meta?.lastSyncedAt ?? null,
  };
}

function settled(work: Promise<void>): Promise<boolean> {
  return work.then(
    () => true,
    () => false,
  );
}

async function signIn(deps: SessionDeps): Promise<Outcome> {
  await deps.loop.hold(() => confirmOwner(deps.store));
  deps.memory.quietUntil = 0;
  deps.memory.signInFailed = false;
  const shown = await settled(deps.bridge.surface.showLive(LIVE_SIGN_IN_PATH));
  return { text: shown ? SIGN_IN : NO_SIGN_IN, redraw: true };
}

async function signOut(deps: SessionDeps): Promise<Outcome> {
  const result = { finished: false };
  await deps.loop.hold(async () => {
    await deps.store.erase();
    await deps.store.putMeta({ ...emptyMeta, signedOut: true });
    deps.memory.quietUntil = deps.now().getTime() + SIGN_OUT_QUIET_MS;
    result.finished = await settled(deps.bridge.surface.signOutFinish());
  });
  return { text: result.finished ? SIGNED_OUT : NOT_SIGNED_OUT, redraw: true };
}

async function syncNow(deps: SessionDeps): Promise<Outcome> {
  const report = await deps.loop.run();
  const text = syncWords.get(report.outcome) ?? 'This copy did not sync. The status line says why.';
  return { text, redraw: true };
}

async function tryNow(deps: SessionDeps): Promise<Outcome> {
  await settled(deps.bridge.surface.probeNow());
  return syncNow(deps);
}

async function back(deps: SessionDeps): Promise<Outcome> {
  const gone = await settled(deps.bridge.surface.back());
  return { text: gone ? '' : 'This screen could not go back. Use the menu to leave it.' };
}

async function goLive(deps: SessionDeps): Promise<Outcome> {
  const url = deps.here();
  const path = desktopScreens.has(url.pathname) ? '/' : `${url.pathname}${url.search}`;
  const shown = await settled(deps.bridge.surface.showLive(path));
  return { text: shown ? '' : 'The live page could not be opened. Try again.' };
}

export function desktopActions(deps: SessionDeps): ReadonlyMap<string, Action> {
  return new Map<string, Action>([
    [`${DESKTOP_ENDPOINT}/sign_in`, () => signIn(deps)],
    [`${DESKTOP_ENDPOINT}/sign_out`, () => signOut(deps)],
    [`${DESKTOP_ENDPOINT}/sync`, () => syncNow(deps)],
    [`${DESKTOP_ENDPOINT}/try_now`, () => tryNow(deps)],
    [`${DESKTOP_ENDPOINT}/back`, () => back(deps)],
    [`${DESKTOP_ENDPOINT}/go_live`, () => goLive(deps)],
    [`${HOLD_ENDPOINT}/request_replica_hold`, (fields) => requestHold(fields, deps)],
  ]);
}
