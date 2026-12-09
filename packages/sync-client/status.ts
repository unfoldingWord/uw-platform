import type { OutboxEntry } from '@uw/contracts';
import { sealState } from './seal.ts';
import type { ReplicaMeta } from './store.ts';

export type SyncStatus =
  | { readonly kind: 'revoked' }
  | { readonly kind: 'check_owner' }
  | { readonly kind: 'erased' }
  | { readonly kind: 'sign_in' }
  | { readonly kind: 'erase_soon'; readonly daysLeft: number }
  | { readonly kind: 'needs_you'; readonly held: number }
  | { readonly kind: 'syncing' }
  | { readonly kind: 'offline'; readonly waiting: number }
  | { readonly kind: 'not_synced' }
  | { readonly kind: 'up_to_date'; readonly at: string };

export type StatusInput = {
  readonly meta: ReplicaMeta | null;
  readonly outbox: readonly OutboxEntry[];
  readonly now: Date;
  readonly syncing: boolean;
  readonly online: boolean;
  readonly erased: boolean;
};

function countIn(outbox: readonly OutboxEntry[], states: readonly string[]): number {
  return outbox.filter((entry) => states.includes(entry.state)).length;
}

function activity(input: StatusInput): SyncStatus | null {
  const held = countIn(input.outbox, ['held']);
  if (held > 0) return { kind: 'needs_you', held };
  if (input.syncing) return { kind: 'syncing' };
  if (!input.online)
    return { kind: 'offline', waiting: countIn(input.outbox, ['waiting', 'sending']) };
  return null;
}

function alarm(input: StatusInput): SyncStatus | null {
  if (input.meta?.revoked === true) return { kind: 'revoked' };
  if (input.erased) return { kind: 'erased' };
  if (input.meta === null) return null;
  if (input.meta.checkOwner) return { kind: 'check_owner' };
  if (input.meta.signedOut) return { kind: 'sign_in' };
  const seal = sealState(input.meta, input.now);
  if (seal.kind === 'erase') return { kind: 'erased' };
  return seal.kind === 'warn' ? { kind: 'erase_soon', daysLeft: seal.daysLeft } : null;
}

export function syncStatus(input: StatusInput): SyncStatus {
  const raised = alarm(input);
  if (raised !== null) return raised;
  const busy = activity(input);
  if (busy !== null) return busy;
  const at = input.meta?.lastSyncedAt ?? null;
  return at === null ? { kind: 'not_synced' } : { kind: 'up_to_date', at };
}
