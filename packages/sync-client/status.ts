import type { OutboxEntry } from '@uw/contracts';
import type { SyncReport } from './engine.ts';
import { clockFrom, sealState } from './seal.ts';
import type { ReplicaMeta, Retention } from './store.ts';

export const refusedReasons = ['not_wired', 'pending_approval', 'not_permitted'] as const;

export type RefusedReason = (typeof refusedReasons)[number];

export type SyncStatus =
  | { readonly kind: 'revoked' }
  | { readonly kind: 'update_needed' }
  | { readonly kind: 'refused'; readonly reason: RefusedReason }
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
  readonly retention?: Retention | null;
  readonly outbox: readonly OutboxEntry[];
  readonly now: Date;
  readonly syncing: boolean;
  readonly online: boolean;
  readonly erased: boolean;
  readonly refused: RefusedReason | null;
  readonly updateNeeded: boolean;
};

type Stopped = Pick<SyncReport, 'outcome' | 'reason'>;

function refusedOf(reason: string | null): RefusedReason | null {
  return refusedReasons.find((known) => known === reason) ?? null;
}

export function stopShown(report: Stopped | null): Pick<StatusInput, 'refused' | 'updateNeeded'> {
  return {
    refused: report?.outcome === 'refused' ? refusedOf(report.reason) : null,
    updateNeeded: report?.outcome === 'update_needed',
  };
}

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

function stopped(input: StatusInput): SyncStatus | null {
  if (input.meta?.revoked === true) return { kind: 'revoked' };
  if (input.erased) return { kind: 'erased' };
  if (input.updateNeeded) return { kind: 'update_needed' };
  if (input.refused !== null) return { kind: 'refused', reason: input.refused };
  return null;
}

function alarm(input: StatusInput): SyncStatus | null {
  const stop = stopped(input);
  if (stop !== null) return stop;
  if (input.meta?.checkOwner === true) return { kind: 'check_owner' };
  if (input.meta?.signedOut === true) return { kind: 'sign_in' };
  const clock = clockFrom(input.meta, input.retention ?? null);
  if (clock === null) return null;
  const seal = sealState(clock, input.now);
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
