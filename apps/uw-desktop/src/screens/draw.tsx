import { jsx } from 'hono/jsx';
import { Shell } from '@uw/ui/components/shell.tsx';
import type { OfflineConfig } from '@uw/offline-ui/offline-config';
import { changeableHere } from '@uw/offline-ui/offline-eligible';
import {
  contextOf,
  type OfflineDeps,
  type ScreenContext,
  type Shown,
} from '@uw/offline-ui/screens/context';
import { offlineFrame, statusRole } from '@uw/offline-ui/screens/frame';
import { matchScreen, offlineScreens } from '@uw/offline-ui/screens/registry';
import { renderOffline } from '@uw/offline-ui/screens/render';
import type { SyncStatus } from '@uw/sync-client/status';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { DesktopForm } from './desktop-form.tsx';
import { desktopNav, SETTINGS_PATH, SIGN_OUT_PATH, SIGNING_IN_PATH } from './paths.ts';
import { settingsScreen, type DesktopFacts, type KeptCopy } from './settings.tsx';
import { signOutScreen } from './sign-out.tsx';
import { signingInScreen } from './signing-in.tsx';

export type DrawDeps = {
  readonly store: ReplicaStore;
  readonly now: Date;
  readonly config: OfflineConfig;
  readonly facts: () => Promise<DesktopFacts>;
  readonly status?: SyncStatus;
  readonly timeZone?: string;
};

type DesktopScreen = (
  copy: KeptCopy,
  facts: DesktopFacts,
  context: ScreenContext,
) => Promise<Shown>;

const NEEDS_CONNECTION = 'needs-connection';

function needsConnection(_copy: KeptCopy, _facts: DesktopFacts, context: ScreenContext) {
  const fallback = offlineScreens.find((screen) => screen.name === NEEDS_CONNECTION);
  if (fallback === undefined) throw new Error('the copy has no needs-connection screen');
  return fallback.show(context, new Map());
}

const desktopScreens: ReadonlyMap<string, DesktopScreen> = new Map<string, DesktopScreen>([
  [SETTINGS_PATH, settingsScreen],
  [SIGN_OUT_PATH, signOutScreen],
  [SIGNING_IN_PATH, (_copy, facts) => signingInScreen(facts)],
]);

async function desktopPage(context: ScreenContext, shown: Shown): Promise<string> {
  const html = await jsx(Shell, {
    title: shown.title,
    frame: offlineFrame(context.meta, context.config, await statusRole(context), desktopNav),
    current: shown.current,
    crumbs: shown.crumbs,
    stylesheet: context.config.appCssPath,
    children: shown.body,
  }).toString();
  return `<!DOCTYPE html>${html}`;
}

async function editedOnPlatform(id: string, store: ReplicaStore): Promise<boolean> {
  const meta = await store.getMeta();
  const page = await store.getRow('pages', id);
  if (meta === null || meta.checkOwner || page === null) return false;
  return !changeableHere(meta.held, page.jdArea);
}

async function ownScreen(url: URL, store: ReplicaStore): Promise<DesktopScreen | null> {
  const own = desktopScreens.get(url.pathname);
  if (own !== undefined) return own;
  const { screen, params } = matchScreen(url.pathname);
  const sensitive =
    screen.name === 'page-edit' && (await editedOnPlatform(params.get('id') ?? '', store));
  return sensitive ? needsConnection : null;
}

function offlineOf(deps: DrawDeps): OfflineDeps {
  return {
    store: deps.store,
    now: deps.now,
    config: deps.config,
    ...(deps.status === undefined ? {} : { status: deps.status }),
    ...(deps.timeZone === undefined ? {} : { timeZone: deps.timeZone }),
  };
}

const back = <DesktopForm command="back" label="Back" scope="desktop-back" />;

export async function drawDesktop(url: URL, deps: DrawDeps): Promise<string> {
  const offline = offlineOf(deps);
  const own = await ownScreen(url, deps.store);
  if (own === null) return renderOffline(url, { ...offline, nav: desktopNav, back });
  const context = await contextOf(offline);
  const meta = (await deps.store.getMeta()) ?? emptyMeta;
  return desktopPage(context, await own({ store: deps.store, meta }, await deps.facts(), context));
}
