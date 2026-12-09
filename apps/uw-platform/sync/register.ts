import {
  SYNC_PROTOCOL,
  type ErrorReason,
  type RegisterReplicaReply,
  type RegisterReplicaRequest,
  type ReplicaListReply,
  type RevokeReplicaCommand,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { revokeHoldsOf } from './holds.ts';
import { CACHE_DAYS, freshCursor } from './pull.ts';
import {
  insertReplica,
  personNameOf,
  replicaById,
  replicasOf,
  revokedSince,
  revokeReplica,
  type StoredReplica,
} from './replicas.ts';

export type SyncCaller = {
  readonly db: Database;
  readonly actor: Principal;
  readonly personId: string;
  readonly at: Date;
};

function isoOf(at: Date | null): string | null {
  return at === null ? null : at.toISOString();
}

export async function registerReplica(
  caller: SyncCaller,
  request: RegisterReplicaRequest,
  sessionFrom: Date | null,
): Promise<RegisterReplicaReply | ErrorReason> {
  const name = await personNameOf(caller.db, caller.personId);
  if (name === null) return 'not_permitted';
  if (await revokedSince(caller.db, caller.personId, sessionFrom)) return 'unauthenticated';
  const replica = await insertReplica(caller.db, caller.personId, request, caller.at);
  return {
    status: 'accepted',
    protocol: SYNC_PROTOCOL,
    replicaId: replica.id,
    cursor: await freshCursor(caller.db),
    person: { id: caller.personId, name },
    maxOfflineDays: replica.maxOfflineDays,
    cacheDays: CACHE_DAYS,
  };
}

function listed(replica: StoredReplica): ReplicaListReply['replicas'][number] {
  return {
    id: replica.id,
    platform: replica.platform,
    label: replica.label,
    createdAt: replica.createdAt.toISOString(),
    lastPulledAt: isoOf(replica.lastPulledAt),
    sealedAt: isoOf(replica.sealedAt),
    revokedAt: isoOf(replica.revokedAt),
    areas: [...replica.areas],
  };
}

export async function listReplicas(caller: SyncCaller): Promise<ReplicaListReply> {
  const own = await replicasOf(caller.db, caller.actor, caller.at);
  return { replicas: own.map(listed) };
}

function mayRevoke(caller: SyncCaller, replica: StoredReplica): boolean {
  if (replica.personId === caller.personId) return true;
  return can(caller.actor, 'admin', { kind: 'org' }, caller.at);
}

export async function revokeOne(
  caller: SyncCaller,
  command: RevokeReplicaCommand,
): Promise<ErrorReason | null> {
  const replica = await replicaById(caller.db, caller.actor, command.replicaId, caller.at);
  if (replica === null || !mayRevoke(caller, replica)) return 'not_permitted';
  const revoked = { by: caller.actor.identity, at: caller.at };
  await caller.db.transaction(async (tx) => {
    await revokeReplica(tx, replica.id, revoked);
    await revokeHoldsOf(tx, replica.id, revoked);
  });
  return null;
}
