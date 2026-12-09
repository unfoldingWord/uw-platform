import assert from 'node:assert/strict';
import { readAllEvents } from '@uw/harness';
import { readSpend } from '../fixtures.ts';
import { itemOf, stepOn, beatOf, value } from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import type { World } from '../world.ts';
import {
  evidenceOf,
  fireTimers,
  setDaily,
  systemOf,
  timedWorld,
  type TimedWorld,
} from '../timers.ts';

const minute = 60_000;
const day = 24 * 60 * minute;

async function firstFiring(world: World, scene: TimedWorld) {
  const set = value(await setDaily(scene, scene.admin, '09:30'));
  assert.equal(set.nextRunAt.toISOString(), '2026-10-01T09:30:00.000Z');
  assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 0 });
  world.adapters.clock.advance(31 * minute);
  assert.deepEqual(value(await fireTimers(scene)), { fired: 1, missed: 0 });
  assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 0 });
  const events = await world.adapters.store.transaction((tx) =>
    readAllEvents(tx, scene.harnessId, null),
  );
  const [fired] = evidenceOf(events, 'timer_fired') as readonly { itemId: string }[];
  assert.ok(fired);
  const item = await itemOf(world, fired.itemId);
  assert.equal(item?.title, 'Daily task 2026-10-01');
  assert.equal(item?.stageKey, 'task');
  const created = events.find((event) => event.name === 'item_created');
  assert.equal(created?.actor, 'agent:timed-task');
  return { itemId: fired.itemId, item };
}

async function runAndSubmit(world: World, scene: TimedWorld, itemId: string) {
  await readSpend(world);
  const beaten = value(await world.kernel.runs.beat(systemOf(world), { limit: 10 }));
  assert.deepEqual(
    beaten.started.map((run) => run.itemId),
    [itemId],
  );
  const [run] = beaten.started;
  assert.ok(run);
  const running = { ...scene, itemId };
  const beat = await beatOf(running);
  value(await stepOn(running, beat, { runId: run.runId, step: 'work' }));
  const submitted = value(
    await world.kernel.items.submit(beat, { itemId, to: null, evidence: {}, change: null }),
  );
  assert.equal(submitted.item.gateStatus, 'done');
  return { started: beaten.started.length, closed: submitted.item.gateStatus };
}

export const scenario = defineScenario({
  id: 'HE-14',
  title:
    'a timer adds one item to its workflow at each slot under the live delegation of its persona, a second firing in the same slot adds nothing, the minute beat runs the item at the task step, and submitting it closes the item so the next slot adds the next one',
  run: async (world) => {
    const scene = await timedWorld(world);
    const { itemId, item } = await firstFiring(world, scene);
    const { started, closed } = await runAndSubmit(world, scene, itemId);
    world.adapters.clock.advance(day);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 1, missed: 0 });
    return {
      state: {
        firstItem: item?.title ?? null,
        stage: item?.stageKey ?? null,
        closed,
        started,
      },
    };
  },
});
