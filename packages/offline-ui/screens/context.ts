import type { Child } from 'hono/jsx';
import type { JdArea } from '@uw/contracts';
import { readableRows } from '@uw/sync-client/cache';
import { memoryStore } from '@uw/sync-client/memory-store';
import { eraseIfExpired } from '@uw/sync-client/seal';
import { emptyMeta, type ReplicaMeta, type ReplicaStore } from '@uw/sync-client/store';
import type { NavItem } from '@uw/ui/components/sidebar.tsx';
import type { Crumb } from '@uw/ui/components/top-bar.tsx';
import type { OfflineConfig } from '../offline-config.ts';

export type OfflineDeps = {
  readonly store: ReplicaStore;
  readonly now: Date;
  readonly config: OfflineConfig;
  readonly nav?: readonly NavItem[];
};

export type ScreenContext = OfflineDeps & {
  readonly meta: ReplicaMeta;
  readonly erased: boolean;
  readonly names: ReadonlyMap<string, string>;
  readonly held: readonly JdArea[];
};

export type Shown = {
  readonly title: string;
  readonly current: string;
  readonly crumbs: readonly Crumb[];
  readonly body: Child;
};

function hidden(deps: OfflineDeps): ScreenContext {
  const meta = { ...emptyMeta, checkOwner: true };
  return { ...deps, store: memoryStore(), meta, erased: false, names: new Map(), held: [] };
}

export async function contextOf(deps: OfflineDeps): Promise<ScreenContext> {
  const erased = await eraseIfExpired(deps.store, deps.now);
  const meta = (await deps.store.getMeta()) ?? emptyMeta;
  if (meta.checkOwner) return hidden(deps);
  const people = await readableRows(deps.store, 'people', meta, deps.now);
  const names = new Map(people.map((person) => [person.id, person.name]));
  if (meta.person !== null) names.set(meta.person.id, meta.person.name);
  return { ...deps, meta, erased, names, held: meta.held };
}

export function nameOf(context: ScreenContext, id: string): string {
  return context.names.get(id) ?? 'Someone';
}

export function authorName(context: ScreenContext, identity: string): string {
  const id = identity.slice(identity.indexOf(':') + 1);
  return nameOf(context, id);
}
