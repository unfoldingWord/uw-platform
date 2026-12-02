import assert from 'node:assert/strict';
import { seedPage } from '@uw/db/test-seed';
import { software, type Caller, type KernelOutcome } from '@uw/harness';
import { createSimHarness, simAdvance, simCaller, simPerson, simRowan } from '../fixtures.ts';
import { defineScenario } from '../scenario.ts';
import type { World } from '../world.ts';

const person = 'human:00000000-0000-4000-8000-000000000001';
const knowledgeId = '00000000-0000-4000-8000-0000001900a1';
const missingId = '00000000-0000-4000-8000-0000001900a2';

function valueOf<T>(outcome: KernelOutcome<T>): T {
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome.value;
}

type Lane = {
  readonly world: World;
  readonly harnessId: string;
  readonly editor: Caller;
  readonly worker: Awaited<ReturnType<typeof simPerson>>;
};

type Entry = { readonly id: string; readonly label: string; readonly source: string };

async function itemAtScope(lane: Lane, title: string): Promise<string> {
  const { itemId } = valueOf(
    await lane.world.kernel.items.enqueue(lane.editor, {
      harnessId: lane.harnessId,
      title,
      pageId: null,
      priority: 1,
      due: null,
      delegationId: null,
    }),
  );
  await simAdvance(lane.world, {
    harnessId: lane.harnessId,
    itemId,
    worker: lane.worker,
    through: ['package'],
  });
  valueOf(await lane.world.kernel.items.claim(lane.editor, { itemId, delegationId: null }));
  return itemId;
}

async function seedLedger(
  world: World,
  n: number,
  itemId: string,
  entries: readonly Entry[],
  jdArea = '80-89',
) {
  await seedPage(world.database.db, {
    id: `00000000-0000-4000-8000-00000019${n.toString(10).padStart(4, '0')}`,
    type: 'evidence_ledger',
    status: 'draft',
    jdArea,
    bodyMd: '',
    slug: `ledger-${n}`,
    title: `Ledger ${n}`,
    frontmatter: {
      subject: { item: itemId, page: null },
      entries: entries.map((entry) => ({
        ...entry,
        statement: `Statement ${entry.id}`,
        confirmed_by: entry.label === 'confirmed' ? person : null,
        as_of: '2026-12-01',
      })),
    },
  });
}

async function submitScope(lane: Lane, itemId: string) {
  return valueOf(
    await lane.world.kernel.items.submit(lane.editor, {
      itemId,
      to: null,
      evidence: {},
      change: null,
    }),
  );
}

async function heldFor(lane: Lane, n: number, entries: readonly Entry[], jdArea?: string) {
  const itemId = await itemAtScope(lane, `Product page ${n}`);
  await seedLedger(lane.world, n, itemId, entries, jdArea);
  const outcome = await submitScope(lane, itemId);
  assert.equal(outcome.result, 'checks_failed');
  valueOf(await lane.world.kernel.items.release(lane.editor, { itemId, delegationId: null }));
  return outcome.failures;
}

async function hiddenItemOf(lane: Lane): Promise<string> {
  const { harness, admin } = await createSimHarness(lane.world, software, {
    key: 'hidden-records',
    jdArea: '10-19',
  });
  const enqueued = await lane.world.kernel.items.enqueue(simCaller(lane.world, admin), {
    harnessId: harness.id,
    title: 'A task out of reach',
    pageId: null,
    priority: 1,
    due: null,
    delegationId: null,
  });
  return valueOf(enqueued).itemId;
}

async function heldOutOfReach(lane: Lane) {
  const hiddenItem = await hiddenItemOf(lane);
  const said = { id: 'said', label: 'confirmed', source: 'requester' };
  const hiddenTask = await heldFor(lane, 3, [
    said,
    { id: 'task', label: 'observed', source: `item:${hiddenItem}` },
  ]);
  assert.deepEqual(hiddenTask, ['evidence_settled: cited_item_unreadable task']);
  const hiddenLedger = await heldFor(lane, 4, [said], '10-19');
  assert.deepEqual(hiddenLedger, ['evidence_settled: ledger_unreadable']);
  const empty = await heldFor(lane, 5, []);
  assert.deepEqual(empty, ['evidence_settled: ledger_empty']);
  return { hiddenTask, hiddenLedger, empty };
}

async function laneOf(world: World): Promise<Lane> {
  const { harness } = await createSimHarness(world, software);
  valueOf(
    await world.kernel.stages.updateStage(simCaller(world, await simRowan(world)), {
      harnessId: harness.id,
      stageKey: 'scope',
      change: { validators: ['evidence_settled'] },
    }),
  );
  const worker = await simPerson(world, 2, [
    { role: 'editor', scopeKind: 'jd_area', scopeArea: '80-89' },
  ]);
  return { world, harnessId: harness.id, editor: simCaller(world, worker), worker };
}

export const scenario = defineScenario({
  id: 'PE-19',
  title:
    'an item leaves discovery only with an evidence ledger that has no unknown entry and no integrity discrepancy',
  run: async (world) => {
    const lane = await laneOf(world);
    await seedPage(world.database.db, {
      id: knowledgeId,
      type: 'knowledge',
      status: 'active',
      jdArea: '80-89',
      bodyMd: 'The product page lists three resources.',
      slug: 'product-page-facts',
      title: 'Product page facts',
      frontmatter: { jd_category: '81' },
    });

    const bare = await itemAtScope(lane, 'A new product page');
    const none = await submitScope(lane, bare);
    assert.equal(none.result, 'checks_failed');
    assert.deepEqual(none.failures, ['evidence_settled: ledger_missing']);

    const open = await itemAtScope(lane, 'A second product page');
    await seedLedger(world, 1, open, [
      { id: 'pages', label: 'observed', source: `page:${missingId}` },
      { id: 'deadline', label: 'unknown', source: 'requester' },
    ]);
    const unsettled = await submitScope(lane, open);
    assert.equal(unsettled.result, 'checks_failed');
    assert.deepEqual(unsettled.failures, [
      'evidence_settled: unknown_entry deadline',
      'evidence_settled: cited_page_missing pages',
    ]);

    const ready = await itemAtScope(lane, 'A third product page');
    await seedLedger(world, 2, ready, [
      { id: 'pages', label: 'observed', source: `page:${knowledgeId}` },
      { id: 'deadline', label: 'confirmed', source: 'requester' },
      { id: 'owner', label: 'assumed', source: `item:${open}` },
    ]);
    const settled = await submitScope(lane, ready);
    assert.equal(settled.result, 'advanced');
    const outOfReach = await heldOutOfReach(lane);

    return {
      state: {
        withoutLedger: none.failures,
        unsettled: unsettled.failures,
        settled: settled.result,
        ...outOfReach,
      },
    };
  },
});
