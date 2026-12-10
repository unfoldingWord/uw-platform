import {
  HOLD_MAX_DAYS,
  identitySchema,
  type DeclineReplicaHoldCommand,
  type ErrorReason,
  type GrantReplicaHoldCommand,
  type RequestReplicaHoldCommand,
  type RevokeReplicaHoldCommand,
} from '@uw/contracts';
import { can, type AclResource } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import { advisoryLock, advisoryLocks } from '@uw/db/advisory-locks';
import type { Transaction } from '@uw/db/client';
import { resolveGrants } from '@uw/db/store';
import {
  auditHold,
  expireHolds,
  insertHold,
  lockHold,
  openHoldsOf,
  updateHold,
  type HoldRow,
} from './holds.ts';
import type { SyncCaller as HoldCaller } from './register.ts';
import { replicaById } from './replicas.ts';

type Locked = { readonly tx: Transaction; readonly live: Principal; readonly at: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

function areaOf(hold: HoldRow): AclResource {
  return { kind: 'area', area: hold.jdArea };
}

async function locked<T>(caller: HoldCaller, work: (held: Locked) => Promise<T>): Promise<T> {
  return caller.db.transaction(async (tx) => {
    await tx.execute(advisoryLock(advisoryLocks.grantCommands));
    const grants = await resolveGrants(tx, caller.personId, { at: caller.at, lock: 'share' });
    return work({ tx, live: { ...caller.actor, grants }, at: caller.at });
  });
}

async function mayAsk(caller: HoldCaller, command: RequestReplicaHoldCommand): Promise<boolean> {
  const { db, actor, at } = caller;
  const replica = await replicaById(db, actor, command.replicaId, at);
  if (replica === null || replica.personId !== caller.personId) return false;
  if (replica.platform !== 'desktop' || replica.revokedAt !== null || replica.sealedAt !== null)
    return false;
  return can(actor, 'read', { kind: 'area', area: command.area }, at);
}

export async function requestHold(
  caller: HoldCaller,
  command: RequestReplicaHoldCommand,
): Promise<ErrorReason | null> {
  if (!(await mayAsk(caller, command))) return 'not_permitted';
  return locked(caller, async ({ tx, live, at }) => {
    if (!can(live, 'read', { kind: 'area', area: command.area }, at)) return 'not_permitted';
    await expireHolds(tx, { actor: live.identity, at }, command.replicaId);
    const open = await openHoldsOf(tx, command.replicaId);
    if (open.some((hold) => hold.jdArea === command.area)) return 'grant_exists';
    if ((await lockHold(tx, command.requestId)) !== null) return 'request_in_flight';
    const hold = await insertHold(tx, {
      id: command.requestId,
      replicaId: command.replicaId,
      personId: caller.personId,
      jdArea: command.area,
      reason: command.reason.trim(),
      requestedAt: at,
    });
    await auditHold(tx, { actor: live.identity, at, action: 'request', hold });
    return null;
  });
}

function endRefusal(expiresAt: Date, at: Date): ErrorReason | null {
  if (expiresAt.getTime() <= at.getTime()) return 'expiry_in_past';
  if (expiresAt.getTime() > at.getTime() + HOLD_MAX_DAYS * DAY_MS) return 'invalid_value';
  return null;
}

function holderOf(hold: HoldRow, grants: Principal['grants']): Principal {
  return {
    identity: identitySchema.parse(`human:${hold.personId}`),
    kind: 'person',
    personId: hold.personId,
    email: null,
    grants,
    interactive: false,
  };
}

async function grantRefusal(held: Locked, hold: HoldRow | null): Promise<ErrorReason | null> {
  const { tx, live, at } = held;
  if (hold === null || hold.status !== 'requested') return 'grant_not_found';
  if (!can(live, 'admin', areaOf(hold), at)) return 'not_permitted';
  if (hold.personId === live.personId) return 'second_admin_required';
  const grants = await resolveGrants(tx, hold.personId, { at, lock: 'share' });
  return can(holderOf(hold, grants), 'read', areaOf(hold), at) ? null : 'not_permitted';
}

export async function grantHold(
  caller: HoldCaller,
  command: GrantReplicaHoldCommand,
): Promise<ErrorReason | null> {
  const expiresAt = new Date(command.expiresAt);
  const early = endRefusal(expiresAt, caller.at);
  if (early !== null) return early;
  return locked(caller, async (held) => {
    const hold = await lockHold(held.tx, command.holdId);
    const refused = await grantRefusal(held, hold);
    if (refused !== null || hold === null) return refused;
    const { tx, live, at } = held;
    const after = await updateHold(tx, hold.id, {
      status: 'granted',
      decidedBy: live.identity,
      decidedAt: at,
      expiresAt,
    });
    await auditHold(tx, { actor: live.identity, at, action: 'grant', hold: after });
    return null;
  });
}

export async function declineHold(
  caller: HoldCaller,
  command: DeclineReplicaHoldCommand,
): Promise<ErrorReason | null> {
  return locked(caller, async ({ tx, live, at }) => {
    const hold = await lockHold(tx, command.holdId);
    if (hold === null || hold.status !== 'requested') return 'grant_not_found';
    if (!can(live, 'admin', areaOf(hold), at)) return 'not_permitted';
    const after = await updateHold(tx, hold.id, {
      status: 'declined',
      decidedBy: live.identity,
      decidedAt: at,
    });
    await auditHold(tx, { actor: live.identity, at, action: 'decline', hold: after });
    return null;
  });
}

function mayRevoke(live: Principal, hold: HoldRow, at: Date): boolean {
  return hold.personId === live.personId || can(live, 'admin', areaOf(hold), at);
}

export async function revokeHold(
  caller: HoldCaller,
  command: RevokeReplicaHoldCommand,
): Promise<ErrorReason | null> {
  return locked(caller, async ({ tx, live, at }) => {
    const hold = await lockHold(tx, command.holdId);
    const open = hold !== null && (hold.status === 'requested' || hold.status === 'granted');
    if (hold === null || !open) return 'grant_not_found';
    if (!mayRevoke(live, hold, at)) return 'not_permitted';
    const after = await updateHold(tx, hold.id, {
      status: 'revoked',
      revokedAt: at,
      revokedBy: live.identity,
    });
    await auditHold(tx, { actor: live.identity, at, action: 'revoke', hold: after });
    return null;
  });
}
