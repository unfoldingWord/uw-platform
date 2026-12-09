import type { Child } from 'hono/jsx';
import type { JdArea } from '@uw/contracts';
import { readableRows } from '@uw/sync-client/cache';
import { sealState } from '@uw/sync-client/seal';
import { emptyMeta, type ReplicaMeta, type ReplicaStore } from '@uw/sync-client/store';
import type { Crumb } from '@uw/ui/components/top-bar.tsx';
import type { OfflineConfig } from '../offline-config.ts';

export type OfflineDeps = {
  readonly store: ReplicaStore;
  readonly now: Date;
  readonly config: OfflineConfig;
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

export async function contextOf(deps: OfflineDeps): Promise<ScreenContext> {
  const meta = (await deps.store.getMeta()) ?? emptyMeta;
  const erased = sealState(meta, deps.now).kind === 'erase';
  const people = erased ? [] : await readableRows(deps.store, 'people', meta, deps.now);
  const names = new Map(people.map((person) => [person.id, person.name]));
  if (meta.person !== null) names.set(meta.person.id, meta.person.name);
  return { ...deps, meta, erased, names, held: erased ? [] : meta.held };
}

export function nameOf(context: ScreenContext, id: string): string {
  return context.names.get(id) ?? 'Someone';
}

export function authorName(context: ScreenContext, identity: string): string {
  const id = identity.slice(identity.indexOf(':') + 1);
  return nameOf(context, id);
}
