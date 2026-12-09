import type { JdArea, SyncBoot, SyncCursor } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import { EVERY_AREA, holdableAreas } from './areas.ts';

export type PullPlan = {
  readonly areas: readonly JdArea[];
  readonly kept: readonly JdArea[];
  readonly purge: readonly JdArea[];
  readonly boot: SyncBoot | null;
};

function sorted(areas: Iterable<JdArea>): JdArea[] {
  return [...new Set(areas)].sort();
}

function minus(from: readonly JdArea[], away: readonly JdArea[]): JdArea[] {
  return from.filter((area) => !away.includes(area));
}

function bootOf(cursor: SyncCursor, added: readonly JdArea[], target: readonly JdArea[]) {
  const boot = cursor.boot;
  if (boot === null) {
    return added.length === 0
      ? null
      : { areas: sorted(added), readable: true, source: 0, after: null };
  }
  const starting = boot.source === 0 && boot.after === null;
  const areas = starting ? [...boot.areas, ...added] : boot.areas;
  return { ...boot, areas: sorted(areas.filter((area) => target.includes(area))) };
}

export function planPull(
  actor: Principal,
  request: { readonly held: readonly JdArea[]; readonly cursor: SyncCursor },
  target: readonly JdArea[],
  at: Date,
  holds: ReadonlySet<JdArea>,
): PullPlan {
  const held = sorted(request.held);
  const kept = held.filter((area) => target.includes(area));
  const boot = bootOf(request.cursor, minus(target, held), target);
  const unreadable = minus(EVERY_AREA, holdableAreas(actor, at, holds));
  return {
    areas: sorted([...kept, ...(boot?.areas ?? [])]),
    kept,
    purge: sorted([...minus(held, target), ...unreadable]),
    boot,
  };
}
