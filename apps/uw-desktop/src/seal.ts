import type { JdArea } from '@uw/contracts';
import { purgeLapsedHolds } from '@uw/sync-client/holds';
import { eraseIfExpired } from '@uw/sync-client/seal';
import type { ReplicaStore } from '@uw/sync-client/store';

export type Sealed = { readonly erased: boolean; readonly purged: readonly JdArea[] };

export async function sealCopy(store: ReplicaStore, now: Date): Promise<Sealed> {
  const erased = await eraseIfExpired(store, now);
  const purged = await purgeLapsedHolds(store, now);
  return { erased, purged };
}
