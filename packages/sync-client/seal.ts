import { daysSince } from './days.ts';
import type { ReplicaMeta, ReplicaStore } from './store.ts';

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

export async function eraseIfExpired(store: ReplicaStore, now: Date): Promise<boolean> {
  const meta = await store.getMeta();
  if (meta === null || sealState(meta, now).kind !== 'erase') return false;
  await store.erase();
  return true;
}
