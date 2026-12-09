import { jsx } from 'hono/jsx';
import { Shell } from '@uw/ui/components/shell.tsx';
import type { OfflineConfig } from '@uw/offline-ui/offline-config';
import { changeableHere } from '@uw/offline-ui/offline-eligible';
import { contextOf, type ScreenContext, type Shown } from '@uw/offline-ui/screens/context';
import { offlineFrame } from '@uw/offline-ui/screens/frame';
import { matchScreen } from '@uw/offline-ui/screens/registry';
import { renderOffline } from '@uw/offline-ui/screens/render';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { needsPlatformScreen } from './needs-platform.tsx';
import { desktopNav, SETTINGS_PATH } from './paths.ts';
import { settingsScreen, type DesktopFacts } from './settings.tsx';

export type DrawDeps = {
  readonly store: ReplicaStore;
  readonly now: Date;
  readonly config: OfflineConfig;
  readonly facts: () => Promise<DesktopFacts>;
};

async function desktopPage(context: ScreenContext, shown: Shown): Promise<string> {
  const html = await jsx(Shell, {
    title: shown.title,
    frame: offlineFrame(context.meta, context.config, desktopNav),
    current: shown.current,
    crumbs: shown.crumbs,
    stylesheet: context.config.appCssPath,
    children: shown.body,
  }).toString();
  return `<!DOCTYPE html>${html}`;
}

async function desktopShown(url: URL, deps: DrawDeps): Promise<Shown> {
  if (url.pathname !== SETTINGS_PATH) return needsPlatformScreen(url);
  const meta = (await deps.store.getMeta()) ?? emptyMeta;
  return settingsScreen({ store: deps.store, meta }, await deps.facts());
}

async function editedOnPlatform(id: string, store: ReplicaStore): Promise<boolean> {
  const meta = await store.getMeta();
  const page = await store.getRow('pages', id);
  if (meta === null || meta.checkOwner || page === null) return false;
  return !changeableHere(meta.held, page.jdArea);
}

async function ownScreen(url: URL, store: ReplicaStore): Promise<boolean> {
  if (url.pathname === SETTINGS_PATH) return true;
  const { screen, params } = matchScreen(url.pathname);
  if (screen.name === 'page-edit') return editedOnPlatform(params.get('id') ?? '', store);
  return screen.name === 'needs-connection';
}

export async function drawDesktop(url: URL, deps: DrawDeps): Promise<string> {
  const offline = { store: deps.store, now: deps.now, config: deps.config };
  if (!(await ownScreen(url, deps.store)))
    return renderOffline(url, { ...offline, nav: desktopNav });
  const context = await contextOf(offline);
  return desktopPage(context, await desktopShown(url, deps));
}
