import type { Executor } from '@uw/db/client';
import { expireHolds, revokeHoldsOf } from './holds.ts';
import { idleReplicaIds, pruneReplicas } from './replicas.ts';

export type Retired = {
  readonly replicas: number;
  readonly holds: number;
  readonly revoked: number;
};

export async function retireReplicas(
  db: Executor,
  retiring: { readonly actor: string; readonly at: Date; readonly idleBefore: Date },
): Promise<Retired> {
  const { actor, at, idleBefore } = retiring;
  const holds = await expireHolds(db, { actor, at });
  const idle = await idleReplicaIds(db, idleBefore);
  let revoked = 0;
  for (const id of idle) revoked += await revokeHoldsOf(db, id, { by: actor, at });
  const replicas = await pruneReplicas(db, idleBefore, idle);
  return { replicas, holds, revoked };
}
