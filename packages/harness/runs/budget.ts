import {
  assistantPersonOf,
  eventEvidenceSchemas,
  type BudgetRefusal,
  type Harness,
  type HarnessEvent,
  type Identity,
  type ItemState,
} from '@uw/contracts';
import { bareAgent } from '../access.ts';
import { draft, recordItemEvents, type RecordContext } from '../items/record.ts';
import { lockKeys } from '../lock-keys.ts';
import { refused, type Refused } from '../outcome.ts';
import { activePersonaOn } from '../personas/projection.ts';
import type { RunRow, RunSpend, StoreTransaction } from '../ports.ts';
import { personaPageOf } from './persona.ts';

const CURRENCY = 'USD';
export const HOSTED_RUN_CEILING_MINOR = 1000;

type Spender = { readonly identity: Identity; readonly monthlyMinor: number };
type Reading = {
  readonly why: BudgetRefusal;
  readonly persona: Identity;
  readonly spentMinor: number;
  readonly budgetMinor: number;
  readonly currency: string;
};
export type BudgetScene = {
  readonly item: ItemState;
  readonly harness: Harness;
  readonly identity: Identity;
};
export type MonthWindows = { readonly month: Date; readonly previous: Date };

export function budgetSpent(spentMinor: number, budgetMinor: number): boolean {
  return spentMinor >= budgetMinor;
}

function admitsRun(committedMinor: number, budgetMinor: number): boolean {
  return committedMinor + HOSTED_RUN_CEILING_MINOR <= budgetMinor;
}

export function spentMinorOf(spend: RunSpend): number {
  return spend.meteredMinor + spend.computeMinor;
}

export function monthWindows(at: Date): MonthWindows {
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth();
  return {
    month: new Date(Date.UTC(year, month, 1)),
    previous: new Date(Date.UTC(year, month - 1, 1)),
  };
}

async function hostedSpender(
  tx: StoreTransaction,
  identity: Identity,
  harness: Harness,
): Promise<Spender | null> {
  if (!bareAgent(identity) || assistantPersonOf(identity) !== null) return null;
  const page = personaPageOf((await activePersonaOn(tx, identity, harness.id)) ?? undefined);
  if (page === null || page.frontmatter.run_shape !== 'workflow-run') return null;
  return {
    identity: page.frontmatter.identity,
    monthlyMinor: page.frontmatter.budget.monthly_minor,
  };
}

type Window = { readonly since: Date; readonly live: readonly RunRow[] };

function headroom(run: RunRow): number {
  const recorded = (run.costMinor ?? 0) + (run.computeMinor ?? 0);
  return Math.max(0, HOSTED_RUN_CEILING_MINOR - recorded);
}

async function committedSince(
  tx: StoreTransaction,
  harness: Harness,
  persona: Identity | null,
  window: Window,
): Promise<number> {
  const query = { harnessId: harness.id, persona, since: window.since, until: null };
  const recorded = spentMinorOf(await tx.harnessRuns.read.spendFor(query));
  const reserved = window.live
    .filter((run) => run.costBasis === 'metered' && run.startedAt >= window.since)
    .filter((run) => persona === null || run.persona === persona)
    .reduce((sum, run) => sum + headroom(run), 0);
  return recorded + reserved;
}

function reading(why: BudgetRefusal, persona: Identity, spentMinor: number, budgetMinor: number) {
  return { why, persona, spentMinor, budgetMinor, currency: CURRENCY };
}

async function readingOf(
  tx: StoreTransaction,
  harness: Harness,
  spender: Spender,
  since: Date,
): Promise<Reading | null> {
  const persona = spender.identity;
  const window = { since, live: await tx.harnessRuns.read.live(harness.id) };
  const own = await committedSince(tx, harness, persona, window);
  if (!admitsRun(own, spender.monthlyMinor)) {
    return reading('persona_budget_spent', persona, own, spender.monthlyMinor);
  }
  const budgetMinor = harness.budgetMonthlyMinor;
  if (budgetMinor === null) return null;
  const all = await committedSince(tx, harness, null, window);
  return admitsRun(all, budgetMinor)
    ? null
    : reading('workflow_budget_spent', persona, all, budgetMinor);
}

export async function lockBudgets(
  tx: StoreTransaction,
  identity: Identity,
  harnessId: string,
): Promise<void> {
  if (!bareAgent(identity) || assistantPersonOf(identity) !== null) return;
  await tx.lock(lockKeys.budgetPersona(identity));
  await tx.lock(lockKeys.budgetHarness(harnessId));
}

function sameRefusal(latest: HarnessEvent | undefined, reading: Reading): boolean {
  if (latest?.name !== 'budget_refused') return false;
  const parsed = eventEvidenceSchemas.budget_refused.safeParse(latest.evidence);
  return (
    parsed.success && parsed.data.why === reading.why && parsed.data.persona === reading.persona
  );
}

async function recordOnce(
  tx: StoreTransaction,
  context: RecordContext,
  itemId: string,
  reading: Reading,
): Promise<void> {
  const [latest] = await tx.harnessEvents.read.latestForItems([itemId]);
  if (sameRefusal(latest, reading)) return;
  await recordItemEvents(tx, context, itemId, [draft('budget_refused', { ...reading })]);
}

export async function budgetRefusal(
  tx: StoreTransaction,
  context: RecordContext,
  scene: BudgetScene,
): Promise<Refused | null> {
  const spender = await hostedSpender(tx, scene.identity, scene.harness);
  if (spender === null) return null;
  await lockBudgets(tx, scene.identity, scene.harness.id);
  const reading = await readingOf(tx, scene.harness, spender, monthWindows(context.at).month);
  if (reading === null) return null;
  await recordOnce(tx, context, scene.item.itemId, reading);
  const { why, ...detail } = reading;
  return refused(why, detail);
}
