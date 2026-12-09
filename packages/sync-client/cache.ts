import { syncTableSchema, type SyncTable } from '@uw/contracts';
import { daysSince } from './days.ts';
import type { ReplicaMeta, ReplicaStore, RowOf } from './store.ts';

const cacheReadonlyTables: ReadonlySet<SyncTable> = new Set<SyncTable>([
  syncTableSchema.enum.people,
]);

export function cacheExpired(meta: ReplicaMeta, now: Date): boolean {
  return meta.lastSyncedAt !== null && daysSince(meta.lastSyncedAt, now) > meta.cacheDays;
}

export async function readableRows<T extends SyncTable>(
  store: ReplicaStore,
  table: T,
  meta: ReplicaMeta,
  now: Date,
): Promise<RowOf<T>[]> {
  if (cacheReadonlyTables.has(table) && cacheExpired(meta, now)) return [];
  return store.listRows(table);
}

export async function readableRow<T extends SyncTable>(
  store: ReplicaStore,
  table: T,
  key: string,
  meta: ReplicaMeta,
  now: Date,
): Promise<RowOf<T> | null> {
  if (cacheReadonlyTables.has(table) && cacheExpired(meta, now)) return null;
  return store.getRow(table, key);
}
