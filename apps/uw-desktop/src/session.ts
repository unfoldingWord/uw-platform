import type { SyncReport } from '@uw/sync-client/engine';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import type { SyncLoop } from '@uw/offline-ui/sync-loop';
import type { Bridge } from './bridge.ts';
import { requestHold, type Outcome } from './hold-request.ts';
import { DESKTOP_ENDPOINT, HOLD_ENDPOINT } from './screens/paths.ts';

export type Action = (fields: ReadonlyMap<string, string>) => Promise<Outcome>;

export type SessionDeps = {
  readonly bridge: Bridge;
  readonly store: ReplicaStore;
  readonly loop: SyncLoop;
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
};

const signInRefusals: ReadonlyMap<string, string> = new Map([
  ['no_access_app', 'The platform did not offer a sign-in. Try again later.'],
  ['browser', 'Your browser could not be opened for the sign-in.'],
  ['transfer_failed', 'The sign-in did not finish. Try again.'],
  ['unreadable_token', 'The sign-in could not be read. Try again.'],
  ['keychain', 'This computer did not let the app keep your sign-in.'],
]);

const SIGNED_OUT = 'Signed out. This copy was erased from this computer.';
const KEPT_SIGN_IN =
  'This copy was erased, but this computer did not let the app forget your sign-in. It does not sync again until you sign in.';
const OFFLINE = 'This needs a connection. Try again when you are back online.';
const syncWords: ReadonlyMap<SyncReport['outcome'], string> = new Map([
  ['synced', 'Synced.'],
  ['offline', OFFLINE],
  ['signed_out', 'Sign in again to sync this copy.'],
]);

function refusalOf(reason: unknown): string {
  return signInRefusals.get(String(reason)) ?? 'The sign-in did not finish. Try again.';
}

async function confirmOwner(store: ReplicaStore): Promise<void> {
  const meta = await store.getMeta();
  if (meta === null) return;
  await store.putMeta({
    ...meta,
    signedOut: false,
    checkOwner: meta.checkOwner || meta.replicaId !== null,
  });
}

export async function untilSignIn(store: ReplicaStore): Promise<SyncReport | null> {
  const meta = await store.getMeta();
  if (meta === null || !meta.signedOut || meta.replicaId !== null) return null;
  return {
    outcome: 'signed_out',
    reason: null,
    rounds: 0,
    erased: false,
    sent: 0,
    held: 0,
    waiting: 0,
    syncedAt: meta.lastSyncedAt,
  };
}

async function signIn(deps: SessionDeps): Promise<Outcome> {
  let state: string;
  try {
    state = await deps.bridge.signIn();
  } catch (reason) {
    return { text: refusalOf(reason) };
  }
  await deps.loop.hold(() => confirmOwner(deps.store));
  await deps.loop.run();
  const text = state === 'dev' ? 'No sign-in is needed for a development server.' : 'Signed in.';
  return { text, redraw: true };
}

async function signOut(deps: SessionDeps): Promise<Outcome> {
  let forgot = true;
  await deps.loop.hold(async () => {
    forgot = await deps.bridge.signOut().then(
      () => true,
      () => false,
    );
    await deps.store.erase();
    await deps.store.putMeta({ ...emptyMeta, signedOut: true });
  });
  return { text: forgot ? SIGNED_OUT : KEPT_SIGN_IN, redraw: true };
}

async function syncNow(deps: SessionDeps): Promise<Outcome> {
  const report = await deps.loop.run();
  const text = syncWords.get(report.outcome) ?? 'This copy did not sync. The status line says why.';
  return { text, redraw: true };
}

async function openInBrowser(deps: SessionDeps, path: string): Promise<Outcome> {
  const opened = await deps.bridge.openInBrowser(path).then(
    () => true,
    () => false,
  );
  return { text: opened ? 'Opened in your browser.' : 'Your browser could not be opened.' };
}

export function desktopActions(deps: SessionDeps): ReadonlyMap<string, Action> {
  return new Map<string, Action>([
    [`${DESKTOP_ENDPOINT}/sign_in`, () => signIn(deps)],
    [`${DESKTOP_ENDPOINT}/sign_out`, () => signOut(deps)],
    [`${DESKTOP_ENDPOINT}/sync`, () => syncNow(deps)],
    [
      `${DESKTOP_ENDPOINT}/open_in_browser`,
      (fields) => openInBrowser(deps, fields.get('path') ?? '/'),
    ],
    [`${HOLD_ENDPOINT}/request_replica_hold`, (fields) => requestHold(fields, deps)],
  ]);
}
