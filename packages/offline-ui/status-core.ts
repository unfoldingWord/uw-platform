import { stopShown, syncStatus, type SyncStatus } from '@uw/sync-client/status';
import type { ReplicaStore } from '@uw/sync-client/store';
import type { LoopState } from './sync-loop.ts';

export type StatusMessage = { readonly type: 'sync-status'; readonly status: SyncStatus };

export async function statusNow(
  store: ReplicaStore,
  loop: LoopState,
  now: Date,
): Promise<SyncStatus> {
  const meta = await store.getMeta();
  const outbox = await store.listOutbox();
  const report = loop.report;
  return syncStatus({
    meta,
    retention: await store.getRetention(),
    outbox,
    now,
    syncing: loop.syncing,
    online: report?.outcome !== 'offline',
    erased: report?.erased === true && (meta?.replicaId ?? null) === null,
    ...stopShown(report),
  });
}

export function statusMessage(status: SyncStatus): StatusMessage {
  return { type: 'sync-status', status };
}
