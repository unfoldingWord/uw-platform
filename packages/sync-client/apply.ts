import { syncTableSchema, type SyncPullReply, type SyncRows, type SyncTable } from '@uw/contracts';
import type { AnyRow, ReplicaMeta, ReplicaStore, RowOf } from './store.ts';

export type PulledReply = Extract<SyncPullReply, { status: 'ok' }>;

function rowsFor<T extends SyncTable>(upserts: SyncRows, table: T): readonly RowOf<T>[] {
  const rows = new Map<string, readonly AnyRow[] | undefined>(Object.entries(upserts)).get(table);
  return (rows ?? []) as readonly RowOf<T>[];
}

async function storeUpserts(store: ReplicaStore, upserts: SyncRows): Promise<void> {
  for (const table of syncTableSchema.options) {
    const rows = rowsFor(upserts, table);
    if (rows.length > 0) await store.putRows(table, rows);
  }
}

async function storeDeletes(store: ReplicaStore, deletes: PulledReply['deletes']): Promise<void> {
  for (const table of syncTableSchema.options) {
    const keys = deletes.filter((gone) => gone.table === table).map((gone) => gone.key);
    if (keys.length > 0) await store.deleteRows(table, keys);
  }
}

export async function applyPull(
  store: ReplicaStore,
  meta: ReplicaMeta,
  reply: PulledReply,
): Promise<ReplicaMeta> {
  await store.purgeAreas(reply.purge);
  await storeUpserts(store, reply.upserts);
  await storeDeletes(store, reply.deletes);
  const next: ReplicaMeta = {
    ...meta,
    cursor: reply.cursor,
    held: [...reply.areas],
    lastSyncedAt: reply.syncedAt,
    maxOfflineDays: reply.maxOfflineDays,
    cacheDays: reply.cacheDays,
    holds: reply.holds,
    signedOut: false,
  };
  await store.putMeta(next);
  return next;
}
