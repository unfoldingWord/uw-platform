import { daysSince } from './days.ts';
import { emptyMeta, type ReplicaMeta, type ReplicaStore, type Retention } from './store.ts';

export const WARN_DAYS = 5;

export type SealState =
  | { readonly kind: 'fresh' }
  | { readonly kind: 'warn'; readonly daysLeft: number }
  | { readonly kind: 'erase' };

export function sealState(meta: ReplicaMeta, now: Date): SealState {
  if (meta.lastSyncedAt === null) return { kind: 'fresh' };
  const elapsed = daysSince(meta.lastSyncedAt, now);
  if (elapsed > meta.maxOfflineDays) return { kind: 'erase' };
  if (elapsed < meta.maxOfflineDays - WARN_DAYS) return { kind: 'fresh' };
  return { kind: 'warn', daysLeft: Math.ceil(meta.maxOfflineDays - elapsed) };
}

export function clockFrom(meta: ReplicaMeta | null, kept: Retention | null): ReplicaMeta | null {
  if (meta !== null && meta.lastSyncedAt !== null) return meta;
  return kept === null ? meta : { ...(meta ?? emptyMeta), ...kept };
}

async function clockOf(store: ReplicaStore): Promise<ReplicaMeta | null> {
  const meta = await store.getMeta();
  if (meta !== null && meta.lastSyncedAt !== null) return meta;
  return clockFrom(meta, await store.getRetention());
}

export async function eraseIfExpired(store: ReplicaStore, now: Date): Promise<boolean> {
  const meta = await clockOf(store);
  if (meta === null || sealState(meta, now).kind !== 'erase') return false;
  await store.erase();
  return true;
}
