import type { Principal, Stage } from '@uw/contracts';
import { draft, type EventDraft } from './record.ts';

export type Exit =
  | { readonly kind: 'forward'; readonly from: Stage; readonly to: Stage | null }
  | { readonly kind: 'loop'; readonly from: Stage; readonly to: Stage };

export function resolveExit(stages: readonly Stage[], from: Stage, to: string | null): Exit | null {
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  const next = ordered.find((stage) => stage.position > from.position) ?? null;
  if (to === null || (next !== null && to === next.key)) return { kind: 'forward', from, to: next };
  const fed = from.feeds.includes(to) ? ordered.find((stage) => stage.key === to) : undefined;
  return fed === undefined ? null : { kind: 'loop', from, to: fed };
}

export function isOccasionalTweak(exit: Exit): boolean {
  return exit.kind === 'loop' && exit.to.bracket === 'product_package';
}

export function unattendedLoop(exit: Exit, actor: Principal, delegationId: string | null): boolean {
  return exit.kind === 'loop' && !loopCovered(actor, delegationId);
}

export function exitDrafts(exit: Exit): readonly EventDraft[] {
  if (exit.kind === 'loop') {
    return [draft('loop_edge_taken', { from: exit.from.key, to: exit.to.key, reason: null })];
  }
  return [draft('stage_advanced', { from: exit.from.key, to: exit.to?.key ?? null })];
}

export function loopBack(stages: readonly Stage[], from: Stage): Stage | null {
  const earlier = stages
    .filter((stage) => from.feeds.includes(stage.key) && stage.position < from.position)
    .sort((a, b) => a.position - b.position);
  return earlier[0] ?? null;
}

export function loopCovered(actor: Principal, delegationId: string | null): boolean {
  return delegationId !== null || actor.interactive;
}
