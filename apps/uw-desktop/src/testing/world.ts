import { JSDOM } from 'jsdom';
import type { ReplicaMeta, ReplicaStore } from '@uw/sync-client/store';
import { startDesktop, type Desktop } from '../app.ts';
import type { Host } from '../host.ts';
import type { PlatformRequest, SurfaceMessage } from '../bridge.ts';
import type { DesktopStore } from '../store/owned-files.ts';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { parseFile } from '../folder/markdown.ts';
import { fakeBridge, type FakeAnswer, type FakeBridge } from './fake-bridge.ts';
import { fakeFolder } from './fake-folder.ts';
import { nodeSqlPort } from '../store/testing/node-sql.ts';

const config = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};

export type WorldOptions = {
  readonly meta?: ReplicaMeta;
  readonly seed?: (store: ReplicaStore) => Promise<void>;
  readonly answer?: (request: PlatformRequest) => FakeAnswer;
  readonly at?: Date;
  readonly path?: string;
  readonly theme?: string;
  readonly folder?: string;
  readonly files?: Readonly<Record<string, string>>;
  readonly owned?: Readonly<Record<string, string>>;
};

export type World = {
  readonly window: Host;
  readonly document: Document;
  readonly store: ReplicaStore;
  readonly bridge: FakeBridge;
  readonly desktop: Desktop;
  readonly clock: { at: Date };
  readonly tick: (ms: number) => Promise<void>;
};

type Timer = { readonly ms: number; readonly run: () => void };

function domOf(options: WorldOptions): JSDOM {
  const dom = new JSDOM('', {
    url: `http://tauri.localhost${options.path ?? '/'}`,
  });
  if (options.theme !== undefined) dom.window.localStorage.setItem('uw-theme', options.theme);
  return dom;
}

async function seeded(options: WorldOptions): Promise<DesktopStore> {
  const store = await openSqliteStore(nodeSqlPort());
  if (options.meta !== undefined) await store.putMeta(options.meta);
  await options.seed?.(store);
  for (const [path, text] of Object.entries(options.owned ?? {})) {
    const parsed = parseFile(text);
    const [area = ''] = path.split('/');
    const pageId = parsed?.uwId ?? null;
    await store.putOwned({
      path,
      pageId,
      area,
      version: parsed?.uwVersion ?? null,
      text,
      next: null,
    });
  }
  return store;
}

export async function desktopWorld(options: WorldOptions = {}): Promise<World> {
  const dom = domOf(options);
  const window = dom.window as unknown as Host;
  const store = await seeded(options);
  const folder = fakeFolder(options.folder ?? null);
  for (const [path, text] of Object.entries(options.files ?? {})) folder.files.set(path, text);
  const bridge = fakeBridge(options.answer ?? (() => 'network'), folder);
  const clock = { at: options.at ?? new Date('2026-12-08T10:00:00.000Z') };
  const timers: Timer[] = [];
  let ids = 0;
  const desktop = await startDesktop({
    window,
    bridge,
    store,
    config,
    now: () => clock.at,
    timeZone: 'UTC',
    uuid: () => `00000000-0000-4000-8000-${(++ids).toString(16).padStart(12, '0')}`,
    every: (ms, run) => timers.push({ ms, run }),
  });
  await desktop.settled();
  const tick = async (ms: number) => {
    clock.at = new Date(clock.at.getTime() + ms);
    for (const timer of timers) if (timer.ms <= ms) timer.run();
    await desktop.settled();
  };
  return { window, document: window.document, store, bridge, desktop, clock, tick };
}

export function click(world: World, selector: string): void {
  const target = world.document.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  const event = new world.window.MouseEvent('click', { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
}

export function submit(world: World, selector: string): void {
  const form = world.document.querySelector(selector);
  if (form === null) throw new Error(`no form matches ${selector}`);
  (form as HTMLFormElement).requestSubmit();
}

export function statusText(world: World): string {
  return world.document.querySelector('[data-sync-line]')?.textContent ?? '';
}

export function outcomeOf(world: World, selector: string): string {
  return world.document.querySelector(`${selector} [data-outcome]`)?.textContent ?? '';
}

export async function hear(world: World, message: SurfaceMessage): Promise<void> {
  world.bridge.emit(message);
  await world.desktop.settled();
}

export function callsOf(world: World, command: string): readonly unknown[][] {
  return world.bridge.calls.filter((call) => call[0] === command).map((call) => call.slice(1));
}
