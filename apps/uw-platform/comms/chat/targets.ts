import type { JdArea } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import type { Caller, Kernel } from '@uw/harness';
import { pageTopicTarget } from './topics.ts';

export type HarnessTarget = {
  readonly kind: 'harness';
  readonly harnessId: string;
  readonly itemId: string | null;
  readonly jdArea: JdArea;
};

export type PageTarget = {
  readonly kind: 'page';
  readonly pageId: string;
  readonly jdArea: JdArea;
  readonly channel: string;
  readonly topic: string;
};

export type ChatTarget = HarnessTarget | PageTarget;

export type TargetDeps = { readonly db: Executor; readonly kernel: Kernel };

export type TargetLookup = {
  readonly caller: Caller;
  readonly channel: string;
  readonly topic: string;
};

type Resolver = (deps: TargetDeps, lookup: TargetLookup) => Promise<ChatTarget | null>;

async function harnessTarget(deps: TargetDeps, lookup: TargetLookup) {
  const found = await deps.kernel.reads.zulipTarget(lookup.caller, { topic: lookup.topic });
  if (found.status !== 'accepted') return null;
  return { kind: 'harness', ...found.value } as const;
}

async function pageTarget(deps: TargetDeps, lookup: TargetLookup) {
  const link = await pageTopicTarget(deps.db, lookup.channel, lookup.topic);
  return link === null ? null : ({ kind: 'page', ...link } as const);
}

const chatTargets: ReadonlyMap<ChatTarget['kind'], Resolver> = new Map<
  ChatTarget['kind'],
  Resolver
>([
  ['harness', harnessTarget],
  ['page', pageTarget],
]);

export async function chatTargetOf(
  deps: TargetDeps,
  lookup: TargetLookup,
): Promise<ChatTarget | null> {
  for (const resolve of chatTargets.values()) {
    const target = await resolve(deps, lookup);
    if (target !== null) return target;
  }
  return null;
}
