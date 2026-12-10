import { collectionScreen, collectionsScreen } from './collections.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { homeScreen } from './home.tsx';
import { needsConnectionScreen } from './needs-connection.tsx';
import { newPageScreen } from './new-page.tsx';
import { newTaskScreen } from './new-task.tsx';
import { pageEditScreen } from './page-edit.tsx';
import { pageScreen } from './page.tsx';
import { reconnectScreen } from './reconnect.tsx';
import { rowScreen } from './row.tsx';
import { wikiScreen } from './wiki.tsx';

type ScreenShape = 'List' | 'Document' | 'Form' | 'Board' | 'Overview';
export type Params = ReadonlyMap<string, string>;

export type OfflineScreen = {
  readonly name: string;
  readonly pattern: string;
  readonly shape: ScreenShape;
  readonly show: (context: ScreenContext, params: Params) => Promise<Shown>;
};

const fallback: OfflineScreen = {
  name: 'needs-connection',
  pattern: '/*',
  shape: 'List',
  show: needsConnectionScreen,
};

export const offlineScreens: readonly OfflineScreen[] = [
  { name: 'home', pattern: '/', shape: 'Overview', show: homeScreen },
  { name: 'wiki', pattern: '/wiki', shape: 'List', show: wikiScreen },
  { name: 'page', pattern: '/pages/:id', shape: 'Document', show: pageScreen },
  { name: 'page-edit', pattern: '/pages/:id/edit', shape: 'Form', show: pageEditScreen },
  { name: 'new-page', pattern: '/offline/new-page', shape: 'Form', show: newPageScreen },
  { name: 'collections', pattern: '/collections', shape: 'List', show: collectionsScreen },
  { name: 'collection', pattern: '/collections/:key', shape: 'List', show: collectionScreen },
  { name: 'row', pattern: '/collections/:key/rows/:id', shape: 'Document', show: rowScreen },
  { name: 'new-task', pattern: '/offline/new-task', shape: 'Form', show: newTaskScreen },
  { name: 'reconnect', pattern: '/offline/reconnect', shape: 'List', show: reconnectScreen },
  fallback,
];

function segmentsOf(path: string): readonly string[] {
  return path.split('/').filter((segment) => segment !== '');
}

function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function matched(pattern: string, path: string): Map<string, string> | null {
  const wanted = segmentsOf(pattern);
  const given = segmentsOf(path);
  if (wanted.length !== given.length) return null;
  const params = new Map<string, string>();
  for (const [index, part] of wanted.entries()) {
    const segment = decoded(given.at(index) ?? '');
    if (segment === null) return null;
    if (part.startsWith(':')) params.set(part.slice(1), segment);
    else if (part !== segment) return null;
  }
  return params;
}

export function matchScreen(path: string): { screen: OfflineScreen; params: Params } {
  for (const screen of offlineScreens) {
    const params = screen === fallback ? null : matched(screen.pattern, path);
    if (params !== null) return { screen, params };
  }
  return { screen: fallback, params: new Map() };
}
