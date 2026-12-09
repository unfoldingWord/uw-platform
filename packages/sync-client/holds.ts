import type { JdArea } from '@uw/contracts';
import { purgeUnreadable } from './purge.ts';
import type { ReplicaMeta, ReplicaStore } from './store.ts';

export function lapsedHolds(meta: ReplicaMeta, now: Date): JdArea[] {
  return meta.holds
    .filter((hold) => new Date(hold.until).getTime() <= now.getTime())
    .map((hold) => hold.area);
}

export async function purgeLapsedHolds(store: ReplicaStore, now: Date): Promise<JdArea[]> {
  const meta = await store.getMeta();
  if (meta === null) return [];
  const lapsed = lapsedHolds(meta, now);
  if (lapsed.length === 0) return [];
  await store.purgeAreas(lapsed);
  await purgeUnreadable(store, lapsed);
  await store.putMeta({
    ...meta,
    held: meta.held.filter((area) => !lapsed.includes(area)),
    holds: meta.holds.filter((hold) => !lapsed.includes(hold.area)),
  });
  return lapsed;
}
