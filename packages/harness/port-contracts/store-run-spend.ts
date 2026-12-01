import { describe, expect, it } from 'vitest';
import type { Identity } from '@uw/contracts';
import type { RunRow, Store, StoreTransaction } from '../ports.ts';
import { at, hour, itemOf, seedHarness, uid } from './store-gateway-fixtures.ts';

type SpendSubject = () => { readonly store: Store };

const builder = 'agent:builder' as Identity;
const reviewer = 'agent:reviewer' as Identity;
const october = new Date('2033-10-01T00:00:00.000Z');
const november = new Date('2033-11-01T00:00:00.000Z');

function runOf(base: number, n: number, overrides: Partial<RunRow>): RunRow {
  return {
    id: uid(base + 0x60 + n),
    harnessId: uid(base),
    itemId: uid(base + 11),
    persona: builder,
    personaPageId: null,
    delegationId: null,
    runShape: 'workflow-run',
    engine: 'claude-messages',
    model: 'claude-sonnet-4-5',
    pinnedProvider: 'anthropic',
    resolvedProvider: null,
    steps: [],
    costMinor: null,
    computeMinor: null,
    costBasis: 'metered',
    traceId: uid(base + 0x90 + n),
    outcome: 'completed',
    hibernatedFor: null,
    failure: null,
    gates: [],
    prompts: [],
    startedAt: october,
    endedAt: null,
    ...overrides,
  };
}

function stepOf(tokens: number) {
  return {
    step: 'work' as const,
    tokensIn: tokens,
    tokensOut: tokens,
    costMinor: null,
    computeMinor: null,
    model: 'external',
    resolvedProvider: null,
    toolsCalled: [],
    writes: 0,
    at: at.toISOString(),
  };
}

function seededRuns(base: number): readonly RunRow[] {
  const subscription = { runShape: 'external-run', engine: 'external', costBasis: 'subscription' };
  return [
    runOf(base, 1, { costMinor: 100, computeMinor: 20, startedAt: october }),
    runOf(base, 2, {
      outcome: 'running',
      costMinor: 7,
      startedAt: new Date(november.getTime() - hour),
    }),
    runOf(base, 3, { persona: reviewer, costMinor: 30, startedAt: october }),
    runOf(base, 4, { ...subscription, steps: [stepOf(5), stepOf(10)] } as Partial<RunRow>),
    runOf(base, 5, { costMinor: 1000, startedAt: november }),
    runOf(base, 6, { costMinor: 9, startedAt: new Date(october.getTime() - hour) }),
  ];
}

async function seedRuns(tx: StoreTransaction, base: number, key: string): Promise<void> {
  await seedHarness(tx, base, key);
  await tx.harnessItems.write.insert(itemOf(base, 1), at);
  for (const run of seededRuns(base)) await tx.harnessRuns.write.insert(run);
}

export function describeStoreRunSpend(adapter: string, subject: SpendSubject): void {
  describe(`HE-11 HE-12 HE-13 the run spend of one workflow, on the ${adapter} adapter`, () => {
    it('spendFor totals the runs started in the window, for one persona or all, metered and subscription apart', async () => {
      const read = await subject().store.transaction(async (tx) => {
        await seedRuns(tx, 0xd100, 'gateway-run-spend');
        const of = (persona: Identity | null, since: Date, until: Date | null) =>
          tx.harnessRuns.read.spendFor({ harnessId: uid(0xd100), persona, since, until });
        return {
          month: await of(null, october, november),
          builder: await of(builder, october, november),
          open: await of(builder, october, null),
          elsewhere: await tx.harnessRuns.read.spendFor({
            harnessId: uid(0xd1fe),
            persona: null,
            since: october,
            until: null,
          }),
        };
      });
      expect(read).toEqual({
        month: { meteredMinor: 137, computeMinor: 20, subscriptionTokens: 30 },
        builder: { meteredMinor: 107, computeMinor: 20, subscriptionTokens: 30 },
        open: { meteredMinor: 1107, computeMinor: 20, subscriptionTokens: 30 },
        elsewhere: { meteredMinor: 0, computeMinor: 0, subscriptionTokens: 0 },
      });
    });

    it('setBudget sets a workflow budget, clears it, and reports no harness for an id that names none', async () => {
      const seen = await subject().store.transaction(async (tx) => {
        await seedHarness(tx, 0xd200, 'gateway-workflow-budget');
        const budgetOf = async () =>
          (await tx.harnesses.read.byId(uid(0xd200)))?.budgetMonthlyMinor;
        const before = await budgetOf();
        const set = await tx.harnesses.write.setBudget(uid(0xd200), 50_000);
        const kept = await budgetOf();
        const cleared = await tx.harnesses.write.setBudget(uid(0xd200), null);
        const missing = await tx.harnesses.write.setBudget(uid(0xd2fe), 1);
        return [before, set, kept, cleared, await budgetOf(), missing];
      });
      expect(seen).toEqual([null, true, 50_000, true, null, false]);
    });
  });
}
